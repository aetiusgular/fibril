import { pathKey } from "../../../shared/lib/paths";
import {
  isExcludedDocumentPath,
  turnWrittenPaths,
} from "../../file-cards/model/documentFiles";
import { leafName } from "../../files/model/fileName";
import type { Block } from "../../sessions/model/session";
import type { Artifact } from "../artifacts";
import {
  LIBRARY_KIND_LABELS,
  libraryKind,
  type LibraryKind,
} from "./artifactKind";

export type LibraryItem = {
  /** `saved:<id>` for a document kept in the app, `file:<path>` on disk. */
  key: string;
  title: string;
  kind: LibraryKind;
  updatedAt: number;
  artifactId?: string;
  path?: string;
  /** The chat that last wrote it. */
  sessionId?: string;
  sessionTitle?: string;
  /** The folder that chat worked in. */
  cwd?: string;
};

export type LibrarySession = {
  id: string;
  title: string;
  updatedAt: number;
  /** The folder its agent worked in. */
  cwd: string;
  blocks: readonly Block[];
};

/**
 * Everything the chats made, newest first: documents saved in the app, and
 * files written to disk. A file several chats wrote is listed once, under the
 * chat that wrote it last.
 */
export function libraryItems(
  artifacts: readonly Artifact[],
  sessions: readonly LibrarySession[],
): LibraryItem[] {
  const titles = new Map(sessions.map((entry) => [entry.id, entry.title]));
  const files = new Map<string, LibraryItem>();
  for (const session of [...sessions].sort(newestFirst)) {
    for (const path of turnWrittenPaths(session.blocks, session.cwd)) {
      const kind = libraryKind(path);
      if (!kind || isExcludedDocumentPath(path, session.cwd)) continue;
      const key = `file:${pathKey(path)}`;
      if (files.has(key)) continue;
      files.set(key, {
        key,
        title: leafName(path),
        kind,
        updatedAt: session.updatedAt,
        path,
        sessionId: session.id,
        sessionTitle: session.title,
        cwd: session.cwd,
      });
    }
  }
  const saved = artifacts.map((artifact): LibraryItem => ({
    key: `saved:${artifact.id}`,
    title: artifact.title,
    kind: artifact.kind === "html" ? "page" : "note",
    updatedAt: artifact.updatedAt,
    artifactId: artifact.id,
    sessionId: artifact.sourceSessionId,
    sessionTitle: titles.get(artifact.sourceSessionId ?? ""),
    cwd: artifact.sourceCwd,
  }));
  return [...saved, ...files.values()].sort(newestFirst);
}

function newestFirst(a: { updatedAt: number }, b: { updatedAt: number }) {
  return b.updatedAt - a.updatedAt;
}

/** Takes the time from the file itself, and drops files that are gone. */
export function withFileTimes(
  items: readonly LibraryItem[],
  times: ReadonlyMap<string, number | null>,
): LibraryItem[] {
  return items
    .flatMap((item) => {
      if (!item.path) return [item];
      const time = times.get(item.path);
      if (time === null) return [];
      return [time === undefined ? item : { ...item, updatedAt: time }];
    })
    .sort(newestFirst);
}

export function filterLibrary(
  items: readonly LibraryItem[],
  query: string,
  kind: LibraryKind | null,
): LibraryItem[] {
  const needle = query.trim().toLowerCase();
  return items.filter(
    (item) =>
      (!kind || item.kind === kind) &&
      (!needle ||
        [item.title, item.sessionTitle, LIBRARY_KIND_LABELS[item.kind]].some(
          (text) => text?.toLowerCase().includes(needle),
        )),
  );
}
