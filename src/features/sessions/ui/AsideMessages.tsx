import { useRef, useState } from "react";
import { Popover } from "../../../shared/ui/Popover";
import { X } from "../../../shared/ui/icons";
import { type Aside, dropAside, useAsideMessages } from "../model/putAside";

/** The messages put aside, at the message box. A click takes one back into it. */
export function AsideMessages({ onTake }: { onTake: (one: Aside) => void }) {
  const all = useAsideMessages();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  if (!all.length) return null;
  return (
    <div className="px-3 pt-2">
      <button ref={anchor} type="button" aria-haspopup="dialog" aria-expanded={open} onMouseDown={(event) => event.preventDefault()} onClick={() => setOpen(!open)} className="rounded-md border border-content/12 px-2 py-0.5 text-[11px] leading-4 text-content/70 hover:bg-content/8 hover:text-content">
        {all.length === 1 ? "1 message put aside" : `${all.length} messages put aside`}
      </button>
      {open ? (
        <Popover anchor={anchor} align="start" role="dialog" aria-label="Messages put aside" onDismiss={() => setOpen(false)} className="w-80 p-1">
          <ul>
            {all.map((one) => (
              <li key={one.id} className="group flex items-center gap-1 rounded-md hover:bg-content/8">
                <button type="button" title={one.text} onClick={() => { setOpen(false); onTake(one); }} className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-xs text-content/85">
                  {one.text.trim().split("\n")[0] || "No words"}{one.files.length ? <span className="text-content/45"> · {one.files.length === 1 ? "1 file" : `${one.files.length} files`}</span> : null}
                </button>
                <button type="button" aria-label="Delete this message" title="Delete this message" onClick={() => dropAside(one.id)} className="mr-1 grid size-5 shrink-0 place-items-center rounded text-content/40 hover:bg-content/10 hover:text-content"><X className="size-3" /></button>
              </li>
            ))}
          </ul>
        </Popover>
      ) : null}
    </div>
  );
}
