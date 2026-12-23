import { memo, useEffect, useMemo, useState } from "react";
import { statFiles } from "../../../platform/tauri/fs";
import type { Block } from "../../sessions/model/session";
import { subscribeReviewChanged } from "../../sessions/model/checkpoint";
import {
  collectTurnDocuments,
  type DocumentFile,
} from "../model/documentFiles";
import { useShell } from "../../chat-shell/ui/ShellContext";
import { isArtifactPath } from "../../chat-shell/model/artifacts";
import { MadeFileCard } from "../../chat-shell/ui/MadeCard";
import { FileCardList } from "./FileCardList";

const NONE: ReadonlySet<string> = new Set();

/**
 * Cards for the documents one turn wrote, under that turn's reply. A live turn
 * shows only the writes that have already completed.
 */
export const TurnFileCards = memo(function TurnFileCards({
  blocks,
  cwd,
  live,
  end,
  onOpenFile,
}: {
  blocks: readonly Block[];
  cwd?: string;
  live: boolean;
  /** When the turn ended, for the version it left. */
  end?: number;
  onOpenFile: (path: string) => void;
}) {
  const shellActions = useShell();
  const shell = !!shellActions;
  const files = useMemo(() => {
    const written = collectTurnDocuments(blocks, { cwd, live });
    if (!shell) return written;
    // A page or sheet that was changed is a new version of it, so it counts too.
    const known = new Set(written.map((file) => file.path));
    return [
      ...written,
      ...collectTurnDocuments(blocks, { cwd, live, includeEdits: true }).filter(
        (file) => !known.has(file.path) && isArtifactPath(file.path),
      ),
    ];
  }, [blocks, cwd, live, shell]);
  const present = useFilesOnDisk(files, live);
  // While the turn runs its edit cards already name the file, and a question
  // may come after them. The made files are for the end, under the answer.
  if (shell)
    return present.length && !live ? (
      <div data-file-cards className="flex flex-col gap-2 px-4 pt-1 pb-3">
        {present.map((file) => (
          <MadeFileCard key={file.path} file={file} end={end} onOpen={(path) => shellActions?.openBeside(path)} />
        ))}
      </div>
    ) : null;
  return <FileCardList files={present} onOpenFile={onOpenFile} />;
});

/**
 * Drops documents that are no longer on disk. The transcript cannot always
 * tell a deletion from a write (Codex reports both as an edit), and a file
 * can be removed after the turn that wrote it. Cards show at once and a
 * missing file's card is withdrawn when the check returns; if the check
 * itself fails, every card stays.
 */
export function useFilesOnDisk(
  files: readonly DocumentFile[],
  live: boolean,
): readonly DocumentFile[] {
  const [missing, setMissing] = useState(NONE);
  const signature = files.map((file) => file.path).join("\n");
  // Undo takes files away, and a later turn can write them again.
  const [checks, setChecks] = useState(0);
  useEffect(() => {
    if (!signature) return;
    return subscribeReviewChanged(() => setChecks((count) => count + 1));
  }, [signature]);
  useEffect(() => {
    if (!signature) return;
    let stale = false;
    void statFiles(signature.split("\n"))
      .then((stats) => {
        if (stale) return;
        const gone = stats
          .filter((entry) => entry.mtimeMs == null)
          .map((entry) => entry.path);
        setMissing((previous) =>
          gone.length === previous.size &&
          gone.every((path) => previous.has(path))
            ? previous
            : new Set(gone),
        );
      })
      .catch(() => undefined);
    return () => {
      stale = true;
    };
    // Settling re-checks: a file written early in a turn may be gone by its end.
  }, [signature, live, checks]);
  return useMemo(
    () =>
      missing.size > 0
        ? files.filter((file) => !missing.has(file.path))
        : files,
    [files, missing],
  );
}
