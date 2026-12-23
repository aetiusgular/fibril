import { useEffect, useState, type ReactNode } from "react";
import { ShellIcon } from "../../chat-shell/ui/ShellIcon";
import { useMachineSetup } from "../hooks/useMachineSetup";
import { useRemoteMachineTrouble } from "../model/connections";
import { troubleText } from "../model/machineTrouble";
import type { RemoteMachine } from "../model/protocol";
import { MachineProgress } from "./MachineProgress";

const BUTTON = "h-7 shrink-0 cursor-default rounded-md border border-cs-line px-2.5 text-[13px] text-cs-text outline-none hover:bg-cs-selected focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40";

/** A word on the connection, right above the message box it matters for. */
export function LineAboveBox({ alert, text, detail, action, children, ...rest }: {
  alert?: boolean; text: string; detail?: string; action?: { label: string; disabled?: boolean; run: () => void }; children?: ReactNode;
}) {
  return (
    <div {...rest} role={alert ? "alert" : "status"} className="mx-auto mb-1.5 flex w-full max-w-4xl flex-wrap items-center gap-x-3 gap-y-2 rounded-[10px] border border-cs-line bg-cs-side px-3 py-2 text-[13px] text-cs-text">
      {children ?? (
        <>
          <div className="flex min-w-0 flex-1 basis-56 gap-2.5">
            <ShellIcon name="machine" size={14} className="mt-[3px] shrink-0 text-cs-wait" />
            <div className="cs-selectable min-w-0 flex-1 break-words">
              <p className="leading-5">{text}</p>
              {detail ? <p className="line-clamp-4 whitespace-pre-wrap text-xs leading-[18px] text-cs-muted">{detail}</p> : null}
            </div>
          </div>
          {action ? <button type="button" disabled={action.disabled} onMouseDown={(event) => event.preventDefault()} onClick={action.run} className={`${BUTTON} ml-auto`}>{action.label}</button> : null}
        </>
      )}
    </div>
  );
}

/** One lost answer is no news: the next one is asked for a second later. */
const LASTS_MS = 2_000;

/** Says why a chat stands still while its machine gives no answer, and brings the machine back from here. */
export function MachineLine({ machine, tried, onBack }: {
  machine: RemoteMachine; /** Something was to be sent meanwhile. */ tried: boolean; /** The machine may answer again. */ onBack: () => void;
}) {
  const trouble = useRemoteMachineTrouble(machine.id);
  const [lasts, setLasts] = useState(false);
  const gone = !!trouble;
  useEffect(() => {
    if (!gone) return setLasts(false);
    const timer = window.setTimeout(() => setLasts(true), LASTS_MS);
    return () => window.clearTimeout(timer);
  }, [gone]);
  const setup = useMachineSetup(onBack);
  const { setError } = setup;
  useEffect(() => { if (!gone) setError(""); }, [gone, setError]);

  if (setup.busy) return <LineAboveBox data-machine-line text=""><div className="min-w-0 flex-1"><MachineProgress setup={setup} /></div></LineAboveBox>;
  const kept = tried ? " Your message is still in the box." : "";
  if (!trouble) return tried ? <LineAboveBox data-machine-line text={`Connecting to ${machine.name}.${kept}`} /> : null;
  if (!lasts && !tried) return null;
  const again = () => (machine.ssh ? void setup.begin({ machine }) : onBack());
  return setup.error ? (
    <LineAboveBox data-machine-line alert text={`Couldn’t connect to ${machine.name}.${kept}`} detail={setup.error.replace(/^SSH setup failed: /, "")} action={{ label: "Try again", run: again }} />
  ) : (
    <LineAboveBox data-machine-line text={troubleText(machine.name, trouble) + kept} detail={trouble.said} action={{ label: !machine.ssh ? "Try again" : trouble.kind === "stopped" ? "Start it" : "Reconnect", run: again }} />
  );
}
