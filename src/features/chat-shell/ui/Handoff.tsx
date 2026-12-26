import { useState } from "react";
import { copyMessage } from "../../../platform/tauri/clipboard";
import { Shimmer } from "../../../shared/ui/Shimmer";
import { AgentMarkdown } from "../../sessions/ui/AgentMarkdown";
import { HARNESS_TITLE, type Block } from "../../sessions/model/session";
import { handoffSides, recapRows, wordCount, type HandoffNotice } from "../model/handoffView";
import { isYours, type ModelPlace } from "../model/modelPlace";
import { ShellIcon } from "./ShellIcon";

function Swap({ className }: { className?: string }) {
  return (
    <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className ?? ""}`}>
      <path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4" />
    </svg>
  );
}
const PlaceIcon = ({ place }: { place: ModelPlace }) => <ShellIcon name={isYours(place) ? "chip" : "cloud"} size={14} className={isYours(place) ? "text-cs-local" : "text-cs-muted"} />;

/** Sits on the chat box until the message is sent: who gets it, and what goes along. */
export function HandoffNoticeBar({ notice, onUndo, onRecapOnly }: { notice: HandoffNotice; onUndo: () => void; onRecapOnly?: (on: boolean) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-handoff-notice role="status" className="border-b border-cs-line px-4 py-3 font-sans">
      <div className="flex items-start gap-3">
        <Swap className={`mt-0.5 ${notice.leaves ? "text-cs-wait" : "text-cs-muted"}`} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium leading-[18px]">{notice.title}</p>
          <p className="text-[13px] leading-[18px] text-cs-muted">{notice.detail}</p>
        </div>
        <div className="flex shrink-0 items-center gap-3 text-[13px]">
          {notice.recap ? <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="cursor-default outline-none hover:underline focus-visible:underline">{open ? "Hide" : "See what goes"}</button> : null}
          {notice.goes && onRecapOnly ? <button type="button" onClick={() => onRecapOnly(notice.goes === "history")} className="cursor-default outline-none hover:underline focus-visible:underline">{notice.goes === "history" ? "Send only a recap" : "Send the chat"}</button> : null}
          <button type="button" onClick={onUndo} className="cursor-default text-cs-muted outline-none hover:text-cs-text focus-visible:underline">Undo</button>
        </div>
      </div>
      {open && notice.recap ? (
        <div className="cs-scroll ml-[27px] mt-3 max-h-56 overflow-y-auto">
          {notice.goes === "history" ? <Told text={notice.recap} /> : (
            <>
              <Rows recap={notice.recap} />
              <p className="pt-2 text-xs text-cs-faint">If the chat changed files, the agent you are leaving writes a better one when you send.</p>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** Exactly what was sent, as text: nothing in it is a link or a picture to load. */
const Told = ({ text }: { text: string }) => <p className="cs-selectable whitespace-pre-wrap break-words text-[13px] leading-5 text-cs-muted">{text}</p>;

function Rows({ recap, cwd, onOpenFile }: { recap: string; cwd?: string; onOpenFile?: (path: string) => void }) {
  return (
    <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px] leading-5">
      {recapRows(recap).map((row, index) => (
        <div key={index} className="contents">
          <dt className="text-cs-faint">{row.label}</dt>
          <dd className="cs-recap min-w-0 break-words text-cs-muted"><AgentMarkdown text={row.text} cwd={cwd} onOpenFile={onOpenFile} hardBreaks /></dd>
        </div>
      ))}
    </dl>
  );
}

/** Where one agent took over from another, and exactly what it was told. */
export function HandoffCard({ block, blocks, cwd, onOpenFile, onSendHistory }: {
  block: Block; blocks: readonly Block[]; cwd?: string; onOpenFile?: (path: string) => void; onSendHistory?: () => void;
}) {
  const history = block.handoff?.mode === "history";
  // A recap is read at a glance; the chat itself stands above already.
  const [toggled, setOpen] = useState<boolean>();
  const open = toggled ?? !history;
  const [copied, setCopied] = useState(false);
  const meta = block.handoff;
  const sides = handoffSides(blocks, block);
  if (!meta || !sides) return null;
  const preparing = meta.status === "preparing";
  const words = wordCount(block.text);
  return (
    <div data-handoff-card={meta.status} className="flex flex-col gap-3 px-4 py-2 font-sans">
      <div role="separator" aria-label={preparing ? `Preparing a handoff to ${HARNESS_TITLE[meta.to]}` : `Continued with ${sides.to}`} className="flex items-center gap-3 text-[13px]">
        <span className="h-px min-w-4 flex-1 bg-cs-line" />
        {sides.same ? null : (
          <>
            <span className="flex min-w-0 items-center gap-2 text-cs-muted"><PlaceIcon place={sides.fromPlace} /><span className="truncate">{sides.from}</span></span>
            <Swap className="text-cs-faint" />
          </>
        )}
        <span className="flex min-w-0 items-center gap-2"><PlaceIcon place={sides.toPlace} /><span className="truncate font-medium">{sides.to}</span></span>
        <span className="h-px min-w-4 flex-1 bg-cs-line" />
      </div>
      {preparing ? (
        <p role="status" className="flex text-[13px]"><Shimmer duration={1.4}>{history ? "Getting the chat ready for it" : `${HARNESS_TITLE[meta.from]} is writing a recap`}</Shimmer></p>
      ) : block.text.trim() ? (
        <section className="@container rounded-[10px] border border-cs-line bg-cs-side px-4 py-3">
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full cursor-default items-center gap-3 text-left text-sm outline-none focus-visible:underline">
            <ShellIcon name="down" size={12} className={`text-cs-faint transition-transform ${open ? "" : "-rotate-90"}`} />
            <span className="flex min-w-0 flex-1 flex-col @md:flex-row @md:items-center @md:justify-between @md:gap-3">
              <span className="font-medium">What {HARNESS_TITLE[meta.to]} was given</span>
              <span className="text-xs text-cs-faint">{history ? `${meta.engine && !meta.trouble ? `Written by ${meta.engine}` : `${meta.shown} of ${meta.total} entries`}${meta.lookup ? ", the rest can be looked up" : ""}` : <>{sides.same ? "Recap of the chat above" : `Recap of the ${HARNESS_TITLE[meta.from]} chat`}, {words} words</>}</span>
            </span>
          </button>
          {meta.trouble ? <p role="alert" className="pt-2 text-[13px] text-cs-wait">{meta.engine} did not write it, so Fibril sent its own. {meta.trouble}</p> : null}
          {open ? (
            <div className="pt-3">
              {history ? <div className="cs-scroll max-h-72 overflow-y-auto"><Told text={block.text} /></div> : <Rows recap={block.text} cwd={cwd} onOpenFile={onOpenFile} />}
              <div className="flex items-center gap-4 pt-3 text-[13px]">
                {onSendHistory && !history ? <button type="button" onClick={onSendHistory} className="cursor-default outline-none hover:underline focus-visible:underline">Send the chat too</button> : null}
                <button type="button" onClick={() => void copyMessage(block.text).then(() => setCopied(true), () => undefined)} className="cursor-default text-cs-muted outline-none hover:text-cs-text focus-visible:underline">{copied ? "Copied" : "Copy"}</button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
