import { Clock, X } from "../../../shared/ui/icons";
import type { LookAgain } from "../../sessions/model/session";

/** What the chat waits for, over the message field, with a way to call it off. */
export function LookAgainNotice({ value, onCancel }: { value: LookAgain; onCancel?: () => void }) {
  const at = new Date(value.at);
  const when = at.toLocaleString(undefined, { ...(at.toDateString() === new Date().toDateString() ? {} : { weekday: "short" }), hour: "numeric", minute: "2-digit" });
  return (
    <div className="px-2 text-content/55" data-look-again role="status">
      <div className="relative z-0 flex h-8 items-center gap-2 rounded-t-[10px] border border-b-0 border-content/10 bg-content/5 px-2 text-[12px]">
        <Clock className="size-3.5 shrink-0" />
        <span className="shrink-0 text-content/85">Looks again at {when}</span>
        <span className="min-w-0 flex-1 truncate" title={value.what}>{value.what}</span>
        {onCancel ? (
          <button type="button" title="Don’t look again" aria-label="Cancel the later look" onClick={onCancel} className="ml-auto grid size-6 shrink-0 place-items-center rounded-md hover:bg-content/10 hover:text-content">
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
