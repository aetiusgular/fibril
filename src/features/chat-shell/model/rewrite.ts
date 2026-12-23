import { useEffect, useState } from "react";
import { MAX_EDIT_CHARS } from "../../../integrations/harness/core/preview";
import { readTextFile } from "../../../platform/tauri/fs";
import type { Block, ToolPreview } from "../../sessions/model/session";
import { buildUnifiedFile } from "../../source-control/model/unifiedDiff";

const ended = (text: string) => (!text || text.endsWith("\n") ? text : `${text}\n`);

/** What a whole new text changes in the file that is there. Null when that cannot be told. */
export function changeFrom(before: string, preview: ToolPreview): ToolPreview | null {
  const after = preview.lines?.map((line) => line.text);
  // A long text arrives cut, and what is missing must not read as deleted.
  if (!preview.contentOnly || !after || preview.omitted || after.some((text) => text.length > MAX_EDIT_CHARS)) return null;
  // The lines arrive without the file's last newline, so both texts end the same way.
  const built = buildUnifiedFile(ended(before.replace(/\r\n/g, "\n")), ended(after.join("\n")));
  if (!built.additions && !built.deletions) return null;
  const { contentOnly: _whole, ...rest } = preview;
  return {
    ...rest,
    additions: built.additions,
    deletions: built.deletions,
    lines: built.blocks.flatMap((block) =>
      block.kind === "hunk" ? block.lines.flatMap(({ kind, text }) => (kind === "hunk" ? [] : [{ kind, text }])) : [],
    ),
  };
}

/** By block: once the answer is yes, the file no longer holds what it held. */
const known = new Map<string, ToolPreview>();
const KEPT = 200;

/** A step's preview. One that asks to write over a file shows the change to it, not only the new text. */
export function useRewrite(block: Block, cwd?: string): ToolPreview | undefined {
  const preview = block.tool?.preview;
  const asks = !!block.approval && !block.approval.decided;
  const path = preview?.contentOnly ? preview.path : undefined;
  const full = path && (/^(\/|[A-Za-z]:[\\/])/.test(path) ? path : cwd ? `${cwd.replace(/\/+$/, "")}/${path}` : undefined);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!asks || !full || !preview || known.has(block.id)) return;
    let on = true;
    // No such file is the common case: then it is a new one.
    void readTextFile(full).then((before) => {
      const change = changeFrom(before, preview);
      if (!change) return;
      if (known.size >= KEPT) known.delete(known.keys().next().value!);
      known.set(block.id, change);
      if (on) redraw((count) => count + 1);
    }, () => undefined);
    return () => { on = false; };
  }, [asks, block.id, full, preview]);
  return (path && known.get(block.id)) || preview;
}

export const withPreview = (block: Block, preview: ToolPreview | undefined): Block =>
  !block.tool || block.tool.preview === preview ? block : { ...block, tool: { ...block.tool, preview } };
