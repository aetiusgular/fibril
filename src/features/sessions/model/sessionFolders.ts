import { isHexColor } from "../../../shared/lib/colorUtils";
import type { SessionSummary } from "../data/sessionStore";
import { normalizeProjectPath } from "../../projects/model/recents";
import { TAB_GROUP_COLORS } from "../../workspace/model/tabGroups";

const KEY = "fibril.sessionFolders";
const CHANGE_EVENT = "fibril:session-folders-change";
const PINNED_COLLAPSED_KEY = "fibril.pinnedSessionsCollapsed";
const REMINDERS_COLLAPSED_KEY = "fibril.reminderSessionsCollapsed";

export type SessionFolder = {
  id: string;
  name: string;
  sessionIds: string[];
  collapsed: boolean;
  /** Palette index from `TAB_GROUP_COLORS`. Missing or 0 is the default wash. */
  colorIndex?: number;
  /** Custom hex from the folder color picker. Wins over `colorIndex`. */
  customColor?: string;
};

export type SessionFolderTarget =
  { kind: "existing"; folderId: string } | { kind: "new"; name: string };

export type SessionListDropTarget =
  { kind: "folder"; id: string } | { kind: "session"; id: string };

export type SessionListEntry =
  | {
      kind: "folder";
      folder: SessionFolder;
      sessions: SessionSummary[];
    }
  | {
      kind: "pinned";
      collapsed: boolean;
      sessions: SessionSummary[];
    }
  | {
      kind: "reminders";
      collapsed: boolean;
      sessions: SessionSummary[];
    }
  | { kind: "session"; session: SessionSummary };

type StoredFolder = {
  id?: unknown;
  name?: unknown;
  sessionIds?: unknown;
  collapsed?: unknown;
  colorIndex?: unknown;
  customColor?: unknown;
};

export function folderContaining(
  folders: SessionFolder[],
  sessionId: string,
): SessionFolder | undefined {
  return folders.find((folder) => folder.sessionIds.includes(sessionId));
}

export function uniqueFolderName(
  folders: SessionFolder[],
  base = "New folder",
): string {
  const names = new Set(folders.map((folder) => folder.name));
  if (!names.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base} ${n}`;
    if (!names.has(candidate)) return candidate;
  }
}

export function createFolderWithSessions(
  folders: SessionFolder[],
  sessionIds: string[],
  name?: string,
): { folders: SessionFolder[]; id: string } {
  const ids = uniqueIds(sessionIds);
  if (ids.length === 0) return { folders, id: "" };
  const next = removeSessions(folders, ids);
  const id = crypto.randomUUID();
  const folder: SessionFolder = {
    id,
    name: name ?? uniqueFolderName(next),
    sessionIds: ids,
    collapsed: false,
  };
  return { folders: [folder, ...next], id };
}

export function addSessionToFolder(
  folders: SessionFolder[],
  folderId: string,
  sessionId: string,
): SessionFolder[] {
  if (!sessionId || !folders.some((folder) => folder.id === folderId)) {
    return folders;
  }
  const current = folderContaining(folders, sessionId);
  if (current?.id === folderId) return folders;
  return removeEmpty(
    folders.map((folder) => {
      if (folder.id === folderId) {
        return { ...folder, sessionIds: [...folder.sessionIds, sessionId] };
      }
      if (!folder.sessionIds.includes(sessionId)) return folder;
      return {
        ...folder,
        sessionIds: folder.sessionIds.filter((id) => id !== sessionId),
      };
    }),
  );
}

export function placeSessionInFolder(
  folders: SessionFolder[],
  sessionId: string,
  target: SessionFolderTarget,
): SessionFolder[] {
  if (target.kind === "existing") {
    return setFolderCollapsed(
      addSessionToFolder(folders, target.folderId, sessionId),
      target.folderId,
      false,
    );
  }
  const name = target.name.trim();
  if (!name) return folders;
  return createFolderWithSessions(folders, [sessionId], name).folders;
}

export function setFolderCollapsed(
  folders: SessionFolder[],
  folderId: string,
  collapsed: boolean,
): SessionFolder[] {
  const folder = folders.find((entry) => entry.id === folderId);
  if (!folder || folder.collapsed === collapsed) return folders;
  return folders.map((entry) =>
    entry.id === folderId ? { ...entry, collapsed } : entry,
  );
}

export function setFolderCustomColor(
  folders: SessionFolder[],
  folderId: string,
  color: string | null,
): SessionFolder[] {
  const folder = folders.find((entry) => entry.id === folderId);
  if (!folder) return folders;
  if (color == null) {
    if (folder.customColor == null) return folders;
    return folders.map((entry) =>
      entry.id === folderId ? withoutColors(entry) : entry,
    );
  }
  const hex = parseCustomHex(color);
  if (hex == null) return folders;
  if (folder.customColor === hex && folder.colorIndex == null) return folders;
  return folders.map((entry) =>
    entry.id === folderId
      ? { ...withoutColors(entry), customColor: hex }
      : entry,
  );
}

function sanitizeColorIndex(colorIndex: number | null): number | undefined {
  if (
    colorIndex == null ||
    !Number.isInteger(colorIndex) ||
    colorIndex <= 0 ||
    colorIndex >= TAB_GROUP_COLORS.length
  ) {
    return undefined;
  }
  return colorIndex;
}

export function loadSessionFolders(cwd: string): SessionFolder[] {
  const key = storageKey(cwd);
  if (!key) return [];
  return parseStore()[key] ?? [];
}

export function saveSessionFolders(
  cwd: string,
  folders: SessionFolder[],
): void {
  const key = storageKey(cwd);
  if (!key) return;
  try {
    const store = parseStore();
    if (folders.length === 0) delete store[key];
    else store[key] = folders;
    localStorage.setItem(KEY, JSON.stringify(store));
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(CHANGE_EVENT, { detail: { cwd: key } }),
      );
    }
  } catch {
    // private mode / quota
  }
}

/** Move folder and collapsed-section state when a project path changes. */
export function rebaseSessionFolderSettings(from: string, to: string): void {
  const oldKey = storageKey(from);
  const newKey = storageKey(to);
  if (!oldKey || !newKey || oldKey === newKey) return;
  try {
    const folders = parseStore();
    if (oldKey in folders) {
      if (!(newKey in folders)) folders[newKey] = folders[oldKey];
      delete folders[oldKey];
      localStorage.setItem(KEY, JSON.stringify(folders));
    }
    for (const storeKey of [PINNED_COLLAPSED_KEY, REMINDERS_COLLAPSED_KEY]) {
      const raw = localStorage.getItem(storeKey);
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const state = { ...(parsed as Record<string, unknown>) };
      if (!(oldKey in state)) continue;
      if (!(newKey in state)) state[newKey] = state[oldKey];
      delete state[oldKey];
      localStorage.setItem(storeKey, JSON.stringify(state));
    }
  } catch {
    // private mode / quota
  }
}

export function subscribeSessionFolders(
  cwd: string,
  onChange: () => void,
): () => void {
  if (typeof window === "undefined") return () => undefined;
  const key = storageKey(cwd);
  if (!key) return () => undefined;
  const listener = (event: Event) => {
    const changed = (event as CustomEvent<{ cwd?: string }>).detail?.cwd;
    if (changed === key) onChange();
  };
  window.addEventListener(CHANGE_EVENT, listener);
  return () => window.removeEventListener(CHANGE_EVENT, listener);
}

function storageKey(cwd: string): string | null {
  if (!cwd || cwd === "~") return null;
  return normalizeProjectPath(cwd);
}

function parseStore(): Record<string, SessionFolder[]> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, SessionFolder[]> = {};
    for (const [cwd, value] of Object.entries(parsed)) {
      if (!cwd || cwd === "~") continue;
      const folders = parseFolders(value);
      if (folders.length > 0) out[normalizeProjectPath(cwd)] = folders;
    }
    return out;
  } catch {
    return {};
  }
}

function parseFolders(value: unknown): SessionFolder[] {
  if (!Array.isArray(value)) return [];
  const out: SessionFolder[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const folder = parseFolder(item);
    if (!folder || seen.has(folder.id)) continue;
    seen.add(folder.id);
    out.push(folder);
  }
  return out;
}

function parseFolder(value: unknown): SessionFolder | null {
  if (!value || typeof value !== "object") return null;
  const rec = value as StoredFolder;
  if (typeof rec.id !== "string" || !rec.id) return null;
  if (typeof rec.name !== "string") return null;
  const name = rec.name.trim();
  if (!name) return null;
  if (!Array.isArray(rec.sessionIds)) return null;
  const sessionIds = uniqueIds(
    rec.sessionIds.filter((id): id is string => typeof id === "string" && !!id),
  );
  if (sessionIds.length === 0) return null;
  const customColor = parseCustomHex(
    typeof rec.customColor === "string" ? rec.customColor : null,
  );
  const colorIndex = sanitizeColorIndex(
    typeof rec.colorIndex === "number" ? rec.colorIndex : null,
  );
  return {
    id: rec.id,
    name,
    sessionIds,
    collapsed: rec.collapsed === true,
    ...(customColor != null
      ? { customColor }
      : colorIndex != null
        ? { colorIndex }
        : {}),
  };
}

function parseCustomHex(color: string | null | undefined): string | undefined {
  if (typeof color !== "string" || !isHexColor(color)) return undefined;
  return color.toLowerCase();
}

function withoutColors(folder: SessionFolder): SessionFolder {
  const { colorIndex: _index, customColor: _custom, ...rest } = folder;
  return rest;
}

function uniqueIds(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function removeSessions(
  folders: SessionFolder[],
  sessionIds: string[],
): SessionFolder[] {
  const drop = new Set(sessionIds);
  return removeEmpty(
    folders.map((folder) => {
      if (!folder.sessionIds.some((id) => drop.has(id))) return folder;
      return {
        ...folder,
        sessionIds: folder.sessionIds.filter((id) => !drop.has(id)),
      };
    }),
  );
}

function removeEmpty(folders: SessionFolder[]): SessionFolder[] {
  return folders.filter((folder) => folder.sessionIds.length > 0);
}
