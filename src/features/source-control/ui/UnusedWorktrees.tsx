import { useRef, useState } from "react";
import { isEqualOrInside, prettyCwd, projectName } from "../../../shared/lib/paths";
import { remoteTabCwd } from "../../connections/model/connections";
import { parseRemotePath, remotePath } from "../../connections/model/remoteProjects";
import type { Session } from "../../sessions/model/session";
import "../model/machineWorktrees";
import { OPEN_CHAT, type RemoveWorktree, removeUnused, type UnusedWorktree, unusedWorktrees } from "../model/worktrees";

const DAYS = 14;
const BUTTON = "h-7.5 rounded-md bg-content/8 px-2.5 text-[12px] hover:bg-content/12 disabled:opacity-40";

/** Looks for worktrees nobody uses any more, and deletes those the person leaves ticked. */
export function UnusedWorktrees({ cwd, liveSessions = [], onRemove, onRemoved }: { cwd: string; liveSessions?: readonly Session[]; onRemove: RemoveWorktree; onRemoved: () => unknown }) {
  const live = useRef(liveSessions);
  live.current = liveSessions;
  // The tab of a chat on a machine stands in the project. The chat itself can work in a worktree.
  const workCwd = ({ id, cwd, worktreeCwd }: Session) => {
    const there = parseRemotePath(cwd);
    const own = there && remoteTabCwd(cwd, id);
    return own ? remotePath(there.environmentId, own) : worktreeCwd || cwd;
  };
  const inUse = (path: string) => live.current.some((session) => !session.worktreeRemoved && isEqualOrInside(workCwd(session), path));
  const [found, setFound] = useState<UnusedWorktree[] | null>(null);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const look = async () => {
    setBusy(true);
    try {
      setFound(await unusedWorktrees(cwd, DAYS));
      setLeft(new Set());
    } catch (error) {
      setNotes([error instanceof Error ? error.message : String(error)]);
    }
    setBusy(false);
  };
  const free = found?.filter((tree) => !tree.keep) ?? [];
  const chosen = free.filter((tree) => !left.has(tree.path));
  const remove = async () => {
    setBusy(true);
    const problems: string[] = [];
    for (const tree of chosen) await removeUnused(cwd, tree.path, { days: DAYS, inUse, remove: onRemove }).catch((error) => { problems.push(`${projectName(tree.path)} stays. ${error instanceof Error ? error.message : String(error)}`); });
    setNotes(problems);
    await onRemoved();
    await look();
  };
  return (
    <section aria-label="Unused worktrees" className="flex flex-col gap-2">
      {!found ? (
        <button type="button" disabled={busy} onClick={() => void look()} className={`${BUTTON} w-fit`}>Find unused worktrees</button>
      ) : (
        <>
          <p className="text-[12px] text-content/60">{found.length ? `Not used for ${DAYS} days or more. Deleting keeps their branches, commits and chats.` : `Every worktree was used in the last ${DAYS} days.`}</p>
          <ul className="flex flex-col gap-1">
            {found.map((tree) => (
              <li key={tree.path} className="text-[12px]">
                <label title={prettyCwd(tree.path)} className="flex items-baseline gap-2">
                  <input type="checkbox" disabled={!!tree.keep || busy} checked={!tree.keep && !left.has(tree.path)} onChange={(event) => { const next = new Set(left); if (event.target.checked) next.delete(tree.path); else next.add(tree.path); setLeft(next); }} />
                  <span className="min-w-0 break-all">{projectName(tree.path)}</span>
                  <span className="text-[11px] text-content/45">{tree.keep ? `Stays. ${tree.keep}.` : `Last used ${new Date(tree.usedAt).toLocaleDateString()}${inUse(tree.path) ? `. ${OPEN_CHAT}, so it stays.` : ""}`}</span>
                </label>
              </li>
            ))}
          </ul>
          {free.length ? <button type="button" disabled={busy || !chosen.length} onClick={() => void remove()} className={`${BUTTON} w-fit`}>{chosen.length === 1 ? "Delete 1 worktree" : `Delete ${chosen.length} worktrees`}</button> : null}
        </>
      )}
      {notes.map((note) => <p key={note} role="alert" className="text-[11px] break-words text-red-400">{note}</p>)}
    </section>
  );
}
