import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { statFiles } from "../../../platform/tauri/fs";
import type { Artifact } from "../../artifacts/artifacts";
import { libraryKind, LIBRARY_KIND_LABELS, type LibraryKind } from "../../artifacts/library/artifactKind";
import { collectTurnDocuments } from "../../file-cards/model/documentFiles";
import { projectName } from "../../../shared/lib/paths";
import { sessionWorkCwd, type Session } from "../../sessions/model/session";

export type ArtifactVersion = { n: number; at: number; path: string };
export const VERSIONS_CHANGE = "fibril:artifact-versions-change";
const changed = (path: string) => window.dispatchEvent(new CustomEvent(VERSIONS_CHANGE, { detail: path }));

const counts = new Map<string, string>();
/** Keeps a copy when the file differs from the newest one kept. */
export async function keepVersion(path: string): Promise<ArtifactVersion[]> {
  const versions = await invoke<ArtifactVersion[]>("artifact_version_keep", { path });
  const stamp = versions.map((version) => version.n).join();
  if (counts.get(path) !== stamp) {
    counts.set(path, stamp);
    changed(path);
  }
  return versions;
}
export async function restoreVersion(path: string, n: number) {
  const versions = await invoke<ArtifactVersion[]>("artifact_version_restore", { path, n });
  changed(path);
  return versions;
}
export function useVersions(path: string): ArtifactVersion[] {
  const [versions, setVersions] = useState<ArtifactVersion[]>([]);
  const read = useCallback(() => void invoke<ArtifactVersion[]>("artifact_versions", { path }).then(setVersions, () => undefined), [path]);
  useEffect(() => {
    setVersions([]);
    read();
    const on = (event: Event) => (event as CustomEvent<string>).detail === path && read();
    window.addEventListener(VERSIONS_CHANGE, on);
    return () => window.removeEventListener(VERSIONS_CHANGE, on);
  }, [path, read]);
  return versions;
}
/** The version a turn that ended at `end` left behind. */
export const versionAt = (versions: readonly ArtifactVersion[], end: number | undefined) =>
  (end ? [...versions].reverse().find((version) => version.at <= end + 20_000) : undefined) ?? versions[versions.length - 1];

const done = new WeakSet<object>();
/** When a chat stops, what its last turn made is kept as a version. */
export function useKeepVersions(sessions: readonly Session[], on: boolean) {
  useEffect(() => {
    if (!on) return;
    for (const session of sessions) {
      if (session.busy || !session.blocks.length || done.has(session.blocks)) continue;
      done.add(session.blocks);
      const from = session.blocks.map((block) => block.role).lastIndexOf("user");
      if (from < 0) continue;
      for (const file of collectTurnDocuments(session.blocks.slice(from), { cwd: sessionWorkCwd(session), includeEdits: true })) {
        if (isArtifactPath(file.path)) void keepVersion(file.path).catch(() => undefined);
      }
    }
  }, [sessions, on]);
}

/** Things to look at rather than edit: these open in the artifact pane. */
export function isArtifactPath(path: string): boolean {
  const kind = libraryKind(path);
  return kind === "page" || kind === "pdf" || kind === "image" || kind === "video" || kind === "spreadsheet";
}
export const kindLabel = (path: string) => {
  const kind = libraryKind(path);
  return kind ? LIBRARY_KIND_LABELS[kind] : "File";
};
/** "gate-report.html" as "Gate report". */
export function artifactName(path: string): string {
  const base = projectName(path).replace(/\.[A-Za-z0-9]+$/, "");
  const words = base.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : projectName(path);
}

/** Puts a page or document that is kept in the app into a file, and says where. */
export const savedArtifactFile = (artifact: Pick<Artifact, "id" | "title" | "kind" | "body">) =>
  invoke<string>("artifact_saved_file", { id: artifact.id, title: artifact.title, html: artifact.kind === "html", body: artifact.body });

export const ARTIFACT_TABS: [string, LibraryKind[] | null][] = [
  ["All", null], ["Web pages", ["page"]], ["Notes", ["note", "text", "document"]], ["Spreadsheets", ["spreadsheet"]], ["Images", ["image", "video"]], ["PDFs", ["pdf", "presentation"]],
];

/** Rows of a comma or tab separated file; quotes may hold separators and line ends. */
export function parseSheet(text: string, separator: "," | "\t", limit = 2_000): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const end = () => { row.push(cell); cell = ""; };
  for (let at = 0; at < text.length && rows.length < limit; at += 1) {
    const char = text[at];
    if (quoted) {
      if (char === '"' && text[at + 1] === '"') { cell += '"'; at += 1; } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === separator) end();
    else if (char === "\n") { end(); rows.push(row); row = []; } else if (char !== "\r") cell += char;
  }
  if (rows.length < limit && (cell || row.length)) { end(); rows.push(row); }
  return rows;
}

/** The file's own time, so a view reads it again after a change. */
export function useFileTime(path: string, active: boolean): number {
  const [time, setTime] = useState(0);
  useEffect(() => {
    if (!active) return;
    let on = true;
    const read = () => void statFiles([path]).then(([stat]) => on && setTime(stat?.mtimeMs ?? 0), () => undefined);
    read();
    const timer = window.setInterval(read, 1_500);
    return () => { on = false; window.clearInterval(timer); };
  }, [path, active]);
  return time;
}
