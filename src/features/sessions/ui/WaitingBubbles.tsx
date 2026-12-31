import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Pencil, Trash2 } from "../../../shared/ui/icons";
import { isImeComposition } from "../../../shared/lib/keyboard";
import { MOD } from "../../../platform/tauri/platform";
import { noteCardMeta } from "../../notes/notes";
import { NoteMiniCard } from "../../notes/ui/NoteMiniCard";
import type { MessageQueueStatus, QueuedMessage } from "../model/session";
import { AutomaticLabel, CopyTurnButton } from "./AgentTranscript";
import { AttachmentChip } from "./AttachmentChip";

type Props = {
  messages: readonly QueuedMessage[];
  status?: MessageQueueStatus;
  onDelete: (messageId: string) => void;
  onEdit: (messageId: string, text: string) => void;
  /** It is held back from the agent while it is edited. */
  onEditingChange: (messageId: string, editing: boolean) => void;
  onSendNow: (messageId: string) => void;
  onResume: () => void;
  /** The last answer is a plan that you have not decided on: what a program sent stays until then. */
  planWaits?: boolean;
  onOpenFile?: (path: string) => void;
  /** Puts the keyboard back into the message box. */
  onLeave: () => void;
};

const quiet = "rounded-md p-1 text-content/40 hover:bg-content/8 hover:text-content/70";

/** Messages the agent has not read yet, in the chat under what it is doing. */
export function WaitingBubbles({ messages, status, onResume, planWaits, ...actions }: Props) {
  if (!messages.length) return null;
  const failed = messages.some(({ error }) => error);
  const paused = failed || status === "paused";
  return (
    <div data-waiting-messages className="flex flex-col pt-2">
      {messages.map((message) => (
        <WaitingBubble key={message.id} message={message} paused={paused} behindPlan={!!planWaits && !!message.automatic} {...actions} />
      ))}
      {paused ? (
        <div className="flex items-center justify-end gap-2 pr-4 pb-3 pl-14 font-sans text-xs text-content/50">
          <span>{failed ? "A message couldn't be sent" : messages.every(({ automatic }) => automatic) ? "Not sent, because the last turn was stopped or failed" : "Not sent, because the agent was stopped"}</span>
          <button type="button" onClick={onResume} className="rounded-md px-1.5 py-0.5 text-content/80 hover:bg-content/8 hover:text-content">
            {failed ? "Retry" : "Send"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function WaitingBubble({
  message,
  paused,
  behindPlan,
  onDelete,
  onEdit,
  onEditingChange,
  onSendNow,
  onOpenFile,
  onLeave,
}: Omit<Props, "messages" | "status" | "onResume" | "planWaits"> & { message: QueuedMessage; paused: boolean; behindPlan: boolean }) {
  const { id, text, attachments, noteCard, handoffCard, error, automatic } = message;
  const [draft, setDraft] = useState<string>();
  const editing = draft !== undefined;
  const held = useRef(false);
  const release = useRef(() => {});
  release.current = () => {
    if (held.current) onEditingChange(id, false);
    held.current = false;
  };
  // Leaving the chat in the middle of an edit must not keep it back for good.
  useEffect(() => () => release.current(), []);
  const canSave = !!draft?.trim() || attachments.length > 0;

  const edit = () => {
    setDraft(text);
    held.current = true;
    onEditingChange(id, true);
  };
  const close = () => {
    release.current();
    setDraft(undefined);
    onLeave();
  };
  const save = () => {
    if (!canSave) return;
    // The edit gives it to the agent again by itself.
    held.current = false;
    onEdit(id, draft!);
    close();
  };
  const discard = () => {
    onDelete(id);
    onLeave();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    const go = (sibling: Element | null) => {
      if (sibling instanceof HTMLElement && sibling.dataset.waitingMessage) sibling.focus();
      else if (event.key === "ArrowDown") onLeave();
    };
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      if (!paused) onSendNow(id);
      onLeave();
    } else if (event.key === "Enter") edit();
    else if (event.key === "Backspace" || event.key === "Delete") discard();
    else if (event.key === "Escape") onLeave();
    else if (event.key === "ArrowUp") go(event.currentTarget.previousElementSibling);
    else if (event.key === "ArrowDown") go(event.currentTarget.nextElementSibling);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      data-waiting-message={id}
      tabIndex={-1}
      role="group"
      aria-label="Waiting message"
      onKeyDown={onKeyDown}
      className={`group/waiting flex flex-col pb-3 font-sans outline-none ${automatic ? "items-start pr-14 pl-4" : "items-end pr-4 pl-14"}`}
    >
      <div
        className={`min-w-0 max-w-[min(100%,36rem)] rounded-xl border border-dashed border-content/20 bg-content/5 px-3 py-2 text-sm text-content/70 group-focus/waiting:border-content/50 ${editing ? "w-full" : "w-fit"}`}
      >
        {automatic ? <AutomaticLabel /> : null}
        {attachments.length ? (
          <div className="mb-2 flex flex-wrap gap-1.5 last:mb-0">
            {attachments.map((file) => (
              <AttachmentChip key={file.id} attachment={file} onOpen={onOpenFile} />
            ))}
          </div>
        ) : null}
        {noteCard ? (
          <div className="mb-2 last:mb-0">
            <NoteMiniCard card={noteCardMeta(noteCard)} embedded />
          </div>
        ) : null}
        {editing ? (
          <>
            <textarea
              autoFocus
              aria-label="Edit waiting message"
              value={draft}
              rows={Math.min(8, draft.split("\n").length)}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (isImeComposition(event.nativeEvent)) return;
                if (event.key === "Escape") close();
                else if (event.key === "Enter" && !event.shiftKey) save();
                else return;
                event.preventDefault();
              }}
              className="block w-full resize-none bg-transparent text-sm text-content outline-none"
            />
            <div className="flex justify-end gap-1 pt-1 text-xs">
              <button type="button" onClick={close} className="rounded-md px-2 py-1 text-content/60 hover:bg-content/8">
                Cancel
              </button>
              <button type="button" disabled={!canSave} onClick={save} className="rounded-md bg-content/10 px-2 py-1 text-content hover:bg-content/15 disabled:opacity-40">
                Save
              </button>
            </div>
          </>
        ) : text || handoffCard ? (
          <pre className="line-clamp-4 min-w-0 whitespace-pre-wrap break-words font-sans">{text || handoffCard?.brief}</pre>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="px-3 pt-1 text-xs text-red-400">
          {error}
        </p>
      ) : null}
      {editing ? null : (
        <div className="flex h-7 items-center gap-1 px-1 pt-1 text-xs text-content/50">
          <span className="flex items-center gap-1 opacity-0 transition-opacity group-focus-within/waiting:opacity-100 group-hover/waiting:opacity-100 [@media(hover:none)]:opacity-100">
            <button type="button" title="Edit" aria-label="Edit waiting message" onClick={edit} className={quiet}>
              <Pencil className="size-3.5" />
            </button>
            {text ? <CopyTurnButton text={text} attachments={attachments} label="Copy message" /> : null}
            <button type="button" title="Discard" aria-label="Discard waiting message" onClick={discard} className={quiet}>
              <Trash2 className="size-3.5" />
            </button>
          </span>
          {paused ? null : (
            <>
              <span>{behindPlan ? "Waits until you decide on the plan ·" : "Waiting ·"}</span>
              <button type="button" aria-label="Send now" onClick={() => onSendNow(id)} className="rounded-md text-content/70 hover:text-content">
                Send now <span className="text-content/40">{MOD}⏎</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
