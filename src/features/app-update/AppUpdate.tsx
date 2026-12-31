import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { InstalledUpdate } from "../../app/model/updateNotice";
import {
  downloadUpdate,
  keepRunning,
  later,
  lookForUpdate,
  readAppVersion,
  restartNow,
  restartToUpdate,
  restartWhenDone,
  useUpdater,
  type UpdaterSnapshot,
} from "../../app/model/updater";
import { Modal } from "../../shared/ui/Modal";
import { ShellIcon } from "../chat-shell/ui/ShellIcon";
import { AgentMarkdown } from "../sessions/ui/AgentMarkdown";
import { useOutboundCallAllowed } from "../settings/model/outboundCalls";

const LOOK_EVERY_MS = 6 * 60 * 60_000;
const SHOWN_WORK = 4;

type ButtonProps = { onClick: () => void; children: ReactNode };

function RowButton(props: ButtonProps) {
  return (
    <button
      type="button"
      className="cursor-default rounded-md bg-cs-selected/55 px-2 py-0.5 text-[12px] text-cs-text outline-none hover:bg-cs-selected focus-visible:ring-1 focus-visible:ring-cs-local"
      {...props}
    />
  );
}

/** Null while there is no update to tell of. */
export function updateText(state: UpdaterSnapshot): string | null {
  if (!state.availableVersion) return null;
  switch (state.phase) {
    case "available":
      return `Fibril ${state.availableVersion} is here`;
    case "downloading":
      return `Downloading Fibril ${state.availableVersion}${state.progress === undefined ? "" : `, ${state.progress}%`}`;
    case "ready":
      return state.error ?? "Restart to finish";
    case "asking":
      return "Restarting now would cut off:";
    case "waiting":
      return "Restarts when these are done:";
    case "restarting":
      return "Restarting";
    default:
      return state.error ?? null;
  }
}

export function UpdateWork({ work = [] }: { work?: string[] }) {
  if (!work.length) return null;
  const more = work.length - SHOWN_WORK;
  return (
    <ul className="flex list-disc flex-col pl-4 text-[12px] leading-[18px]">
      {work.slice(0, SHOWN_WORK).map((line, i) => <li key={i} className="break-words">{line}</li>)}
      {more > 0 ? <li>{more} more</li> : null}
    </ul>
  );
}

/** What can be done about the update now. `onLater` is left out where there is nothing to hide. */
export function UpdateButtons({ state, Button, onLater }: { state: UpdaterSnapshot; Button: ComponentType<ButtonProps>; onLater?: () => void }) {
  const [notesOpen, setNotesOpen] = useState(false);
  const { phase } = state;
  const put = onLater ? <Button onClick={onLater}>Later</Button> : null;
  return (
    <>
      {phase === "available" ? (
        <>
          <Button onClick={() => setNotesOpen(true)}>What's new</Button>
          {put}
          <Button onClick={() => void downloadUpdate()}>Update</Button>
        </>
      ) : phase === "error" ? (
        <>
          {put}
          <Button onClick={() => void downloadUpdate()}>Try again</Button>
        </>
      ) : phase === "current" ? (
        onLater ? <Button onClick={onLater}>OK</Button> : null
      ) : phase === "ready" ? (
        <Button onClick={() => void restartToUpdate()}>Restart</Button>
      ) : phase === "asking" ? (
        <>
          <Button onClick={keepRunning}>Not now</Button>
          <Button onClick={() => void restartWhenDone()}>When they are done</Button>
          <Button onClick={() => void restartNow()}>Restart now</Button>
        </>
      ) : phase === "waiting" ? (
        <>
          <Button onClick={keepRunning}>Don't restart</Button>
          <Button onClick={() => void restartNow()}>Restart now</Button>
        </>
      ) : null}
      {notesOpen ? (
        <Modal title="What's new" description={`Fibril ${state.availableVersion}`} className="h-[min(72vh,640px)]" onClose={() => setNotesOpen(false)}>
          <div className="px-5 py-4">
            <AgentMarkdown className="whats-new-md" text={state.notes || "This version came without notes."} streaming={false} />
          </div>
        </Modal>
      ) : null}
    </>
  );
}

/** Looks for new versions of Fibril, and tells of them in a line at the foot of the sidebar. */
export function AppUpdate({ slot, installed, onOpenWhatsNew }: {
  /** Null while there is no sidebar to hold the line. */
  slot: HTMLElement | null;
  /** The update this start finished. */
  installed?: InstalledUpdate | null;
  onOpenWhatsNew: (version: string) => void;
}) {
  const state = useUpdater();
  const allowed = useOutboundCallAllowed("app-update");
  const [updated, setUpdated] = useState<string | null>(null);

  useEffect(() => {
    // With the switch off this only takes an offer back.
    void lookForUpdate();
    if (!allowed) return;
    const timer = window.setInterval(() => void lookForUpdate(), LOOK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [allowed]);

  // An install that broke off leaves its note behind, so the version decides.
  useEffect(() => {
    if (installed) void readAppVersion().then((version) => setUpdated(version === installed.version ? version : null));
  }, [installed]);

  if (!slot) return null;
  const text = state.later && ["available", "error", "current"].includes(state.phase) ? null : updateText(state);
  const line = (says: string, buttons: ReactNode, work?: string[]) => (
    <section aria-label="Fibril update" data-app-update className="mb-1.5 flex flex-col gap-1.5 rounded-[7px] px-2.5 py-1.5 text-[13px] leading-[18px] text-cs-muted">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0"><ShellIcon name="download" size={14} /></span>
        <span role={state.error ? "alert" : "status"} className="min-w-0 flex-1 break-words">{says}</span>
      </div>
      <UpdateWork work={work} />
      <div className="flex flex-wrap gap-1.5 empty:hidden">{buttons}</div>
    </section>
  );
  return createPortal(
    <>
      {updated
        ? line(
            `Updated to ${updated}`,
            <>
              <RowButton onClick={() => { setUpdated(null); onOpenWhatsNew(updated); }}>What's new</RowButton>
              <RowButton onClick={() => setUpdated(null)}>OK</RowButton>
            </>,
          )
        : null}
      {text ? line(text, <UpdateButtons state={state} Button={RowButton} onLater={later} />, state.work) : null}
    </>,
    slot,
  );
}
