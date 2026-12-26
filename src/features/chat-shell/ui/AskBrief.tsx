import { HARNESS_TITLE, type Block, type Session } from "../../sessions/model/session";
import { alwaysAllowHostOptions, networkApprovalView, type ApprovalOptions } from "../../tool-access/model/networkApproval";
import { useRewrite, withPreview } from "../model/rewrite";
import { askFor } from "../model/work";
import { AskedText, DiffLines } from "./WorkTrail";

const NO = "h-7 cursor-default rounded-md px-3 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local";
const YES = "h-7 shrink-0 cursor-default rounded-md bg-cs-text px-3 text-[13px] font-medium text-cs-canvas outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-cs-local";

/** A request to answer outside its chat: all of what is asked, then yes or no. */
export function AskBrief({ block, session, onApproval, onOpen }: {
  block: Block;
  session: Pick<Session, "id" | "harness" | "cwd" | "worktreeCwd">;
  onApproval: (sessionId: string, requestId: number, decision: "allow" | "deny", options?: ApprovalOptions) => void;
  onOpen: () => void;
}) {
  const approval = block.approval;
  const cwd = session.worktreeCwd ?? session.cwd;
  const preview = useRewrite(block, cwd);
  if (!approval) return null;
  const asked = askFor(withPreview(block, preview), session.harness, cwd);
  // Host text comes from the harness: plain text only, never a link.
  const network = networkApprovalView(approval);
  return (
    <>
      <p className="text-[13px] leading-5 text-cs-muted">{asked.title}</p>
      <div className="relative z-10"><AskedText text={asked.detail} lines={6} /></div>
      {approval.reason ? <p className="line-clamp-3 break-words text-[13px] leading-[18px] text-cs-muted" title={approval.reason}>{HARNESS_TITLE[session.harness]} says: “{approval.reason}”</p> : null}
      {network ? <p className="break-all text-xs text-cs-muted">Network access to <span className="font-mono">{network.host}</span> ({network.protocol})</p> : null}
      {preview?.kind === "write" && preview.lines?.length ? <div className="relative z-10 -mx-3.5 mt-1 max-h-64 cs-well overflow-auto border-y border-cs-line"><DiffLines preview={preview} cwd={cwd} /></div> : null}
      <div className="relative z-10 flex min-w-0 items-center gap-2 py-1.5">
        {approval.site || approval.signIn || approval.partial || approval.personOnly ? (
          // Its card in the chat has the page to look at first, or all of a long request.
          <button type="button" onClick={onOpen} className={YES}>Answer in the chat</button>
        ) : (
          <>
            <button type="button" onClick={() => onApproval(session.id, approval.requestId, "allow")} className={YES}>Allow once</button>
            <button type="button" onClick={() => onApproval(session.id, approval.requestId, "deny")} className={NO}>Deny</button>
            {network?.alwaysAllowHost ? <button type="button" onClick={() => onApproval(session.id, approval.requestId, "allow", alwaysAllowHostOptions(network.alwaysAllowHost!))} className={`${NO} min-w-0 truncate`}>Always allow {network.alwaysAllowHost}</button> : null}
          </>
        )}
      </div>
    </>
  );
}
