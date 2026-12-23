import { useEffect, useMemo, useState } from "react";
import { gitFileDiff, type GitChangedFile } from "../../../platform/tauri/fs";
import { ShellIcon } from "../../chat-shell/ui/ShellIcon";
import { buildUnifiedFile, type UnifiedLine } from "../../source-control/model/unifiedDiff";
import { pathKey } from "../../../shared/lib/paths";
import type { EditedBy } from "../model/editedBy";
import { keysFor } from "../model/keyGate";

/** Lines of one file drawn at most. The rest is a click away in a tab. */
const MOST_LINES = 1_500;

const GONE = new Set(["deleted"]);
const STATUS: Record<string, string> = { added: "new", untracked: "new", deleted: "deleted" };

/** Every changed file of a project, how much changed, and which chat did it. */
export function ChangedFiles({ root, files, editedBy, chosen, onChoose, onOpen }: {
  root: string;
  files: readonly GitChangedFile[];
  editedBy: EditedBy | null;
  chosen: GitChangedFile | null;
  onChoose: (file: GitChangedFile) => void;
  onOpen: (file: GitChangedFile) => void;
}) {
  const move = (by: number) => {
    const at = files.findIndex((file) => file.path === chosen?.path);
    const next = files[Math.min(files.length - 1, Math.max(0, at + by))];
    if (next) onChoose(next);
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div
        role="listbox" aria-label="Changed files" tabIndex={0} data-files-list
        aria-activedescendant={chosen ? `changed-${files.findIndex((file) => file.path === chosen.path)}` : undefined}
        ref={(element) => keysFor(element, (event) => {
          if (event.metaKey || event.ctrlKey || event.altKey) return;
          if (event.key === "ArrowDown") move(1);
          else if (event.key === "ArrowUp") move(-1);
          else if (event.key === "Home") move(-files.length);
          else if (event.key === "End") move(files.length);
          else if (event.key === "Enter" && chosen) onOpen(chosen);
          else return;
          event.preventDefault();
        })}
        className="cs-scroll group/rows flex w-[352px] shrink-0 flex-col gap-0.5 overflow-y-auto p-2 outline-none"
      >
        {files.map((file, index) => {
          const on = file.path === chosen?.path;
          const cut = file.relative.lastIndexOf("/");
          const chat = editedBy?.chats.get(pathKey(file.path));
          return (
            <div
              key={file.path} id={`changed-${index}`} role="option" aria-selected={on} data-changed-file={file.relative} title={file.relative}
              onMouseDown={() => onChoose(file)} onDoubleClick={() => onOpen(file)}
              className={`flex h-[46px] shrink-0 cursor-default select-none items-center gap-2.5 rounded-lg px-2.5 ${on ? "bg-(--files-chosen) group-focus-visible/rows:ring-1 group-focus-visible/rows:ring-inset group-focus-visible/rows:ring-cs-local" : "hover:bg-cs-selected/60"}`}
            >
              <ShellIcon name="file" size={16} className={on ? "" : "text-cs-muted"} />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span className={`min-w-0 truncate text-[13px] leading-[18px] ${on ? "font-medium" : ""} ${GONE.has(file.status) ? "line-through" : ""}`}>{file.relative.slice(cut + 1)}</span>
                  <span className="min-w-0 shrink-[3] truncate text-xs text-cs-faint">{cut > 0 ? file.relative.slice(0, cut) : ""}</span>
                </span>
                <span className="flex min-w-0 items-center gap-1.5 text-xs text-cs-muted">
                  {chat ? <ShellIcon name="chat" size={11} className="shrink-0 text-cs-faint" /> : null}
                  <span className="min-w-0 truncate">{chat ? chat : editedBy ? (editedBy.all ? "Not from a chat" : "Not from a recent chat") : "Looking for the chat"}</span>
                </span>
              </span>
              {STATUS[file.status] ? <span className="shrink-0 text-xs text-cs-faint">{STATUS[file.status]}</span> : null}
              <span className="flex shrink-0 gap-1.5 text-xs tabular-nums">
                {file.additions ? <span className="text-cs-add">+{file.additions}</span> : null}
                {file.deletions ? <span className="text-cs-del">-{file.deletions}</span> : null}
              </span>
            </div>
          );
        })}
      </div>
      <Lines root={root} file={chosen} />
    </div>
  );
}

type Shown = { path: string; lines?: readonly UnifiedLine[]; note?: string };

function Lines({ root, file }: { root: string; file: GitChangedFile | null }) {
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    if (!file) return;
    let on = true;
    // Staged alone means nothing newer is on disk, so that is what to show.
    void gitFileDiff(root, file.relative, file.staged && !file.unstaged ? "staged" : "unstaged").then(
      (diff) => {
        if (!on) return;
        if (diff.binary) return setShown({ path: file.path, note: "Not a text file." });
        if (diff.tooLarge) return setShown({ path: file.path, note: "Too large to show here. Open it to see the change." });
        const blocks = buildUnifiedFile(diff.original, diff.current).blocks;
        setShown({ path: file.path, lines: blocks.flatMap((block, at) => (block.kind === "hunk" ? block.lines : at === 0 || at === blocks.length - 1 ? [] : [{ kind: "hunk" as const, text: "", oldNumber: null, newNumber: null }])) });
      },
      (reason) => on && setShown({ path: file.path, note: reason instanceof Error ? reason.message : String(reason) }),
    );
    return () => { on = false; };
  }, [root, file]);
  const lines = useMemo(() => shown?.lines?.slice(0, MOST_LINES), [shown]);
  const left = (shown?.lines?.length ?? 0) - (lines?.length ?? 0);
  return (
    <div data-changed-lines className="cs-scroll min-h-0 min-w-0 flex-1 overflow-auto border-l border-cs-line bg-cs-canvas py-3 font-mono text-xs leading-5">
      {!file || shown?.path !== file.path ? null : shown.note ? <p className="px-4 font-sans text-[13px] text-cs-muted">{shown.note}</p>
        : lines?.length ? (
          <div className="w-max min-w-full">
            {lines.map((line, index) => line.kind === "hunk" ? <div key={index} aria-hidden className="my-1.5 h-px bg-cs-line" /> : (
              <div key={index} data-kind={line.kind} className={`flex whitespace-pre pr-3 ${line.kind === "add" ? "bg-(--cs-add-wash) text-(--cs-add-ink)" : line.kind === "del" ? "bg-(--cs-del-wash) text-(--cs-del-ink)" : "text-cs-muted"}`}>
                <span className="w-11 shrink-0 select-none pr-3 text-right text-cs-faint">{line.newNumber ?? line.oldNumber}</span>
                <span className="w-4 shrink-0 select-none">{line.kind === "add" ? "+" : line.kind === "del" ? "-" : ""}</span>
                <span>{line.text || " "}</span>
              </div>
            ))}
            {left > 0 ? <p className="px-4 pt-2 font-sans text-cs-faint">{left.toLocaleString()} more lines. Open the file to see them all.</p> : null}
          </div>
        ) : <p className="px-4 font-sans text-[13px] text-cs-muted">No lines changed.</p>}
    </div>
  );
}
