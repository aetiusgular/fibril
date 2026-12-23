import type { Block, Session } from "../../sessions/model/session";
import { isToolBlock, toolCallState, toolCategory } from "../../sessions/model/transcriptActivity";
import { shortPath } from "./work";

/** One thing a chat made: a saved artifact, a file it changed, or a picture. */
export type Output = {
  key: string;
  kind: "artifact" | "file" | "image";
  name: string;
  /** Opens this. An artifact's id, or a path. */
  target: string;
  added?: number;
  removed?: number;
  size?: number;
};

const leaf = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() ?? path;

/** What the chat has made so far, newest last, each thing once. */
export function sessionOutputList(blocks: readonly Block[], cwd?: string): Output[] {
  const found = new Map<string, Output>();
  const put = (output: Output) => {
    found.delete(output.key);
    found.set(output.key, output);
  };
  for (const block of blocks) {
    for (const card of block.artifactCards ?? []) put({ key: `a:${card.id}`, kind: "artifact", name: card.title, target: card.id });
    if (block.role === "image" && block.image) {
      put({ key: `i:${block.image.path}`, kind: "image", name: block.image.name || leaf(block.image.path), target: block.image.path, size: block.image.size });
    }
    if (!isToolBlock(block) || toolCategory(block) !== "edit" || toolCallState(block) !== "accepted") continue;
    const preview = block.tool?.preview;
    const path = preview?.path;
    if (!path) continue;
    const key = `f:${shortPath(path, cwd)}`;
    const count = (kind: string) => preview.lines?.filter((line) => line.kind === kind).length ?? 0;
    const before = found.get(key);
    put({
      key, kind: "file", name: leaf(path), target: path,
      added: (before?.added ?? 0) + (preview.additions ?? count("add")),
      removed: (before?.removed ?? 0) + (preview.deletions ?? count("del")),
    });
  }
  return [...found.values()];
}

export type Worker = { harness: Session["harness"]; model: string; modelId: string; turns: number };

/** Every harness and model that took a turn, in the order they came in. */
export function sessionWorkers(blocks: readonly Block[]): Worker[] {
  const found = new Map<string, Worker>();
  for (const block of blocks) {
    // A message that joined a running turn is not a turn of its own.
    if (block.role !== "user" || block.draft || block.sentAt != null || !block.turnModel) continue;
    const { harness, id, name } = block.turnModel;
    const key = `${harness}:${id}`;
    const seen = found.get(key);
    if (seen) seen.turns += 1;
    else found.set(key, { harness, model: name, modelId: id, turns: 1 });
  }
  return [...found.values()];
}

export type PanelTab = "session" | "files" | "graph" | "changes" | "checks";
export const PANEL_TABS: { id: PanelTab; label: string }[] = [
  { id: "session", label: "Session" },
  { id: "files", label: "Explorer" },
  { id: "graph", label: "History" },
  { id: "changes", label: "Source control" },
  { id: "checks", label: "Checks" },
];
const KEY = "fibril.panelTab";
export function loadPanelTab(): PanelTab {
  try {
    const value = localStorage.getItem(KEY);
    return PANEL_TABS.find((tab) => tab.id === value)?.id ?? "session";
  } catch {
    return "session";
  }
}
export function savePanelTab(tab: PanelTab) {
  try {
    localStorage.setItem(KEY, tab);
  } catch {
    /* storage unavailable */
  }
}
