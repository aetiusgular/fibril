import { HeadButton } from "../../chat-shell/ui/ChatSidebar";
import { ShellIcon } from "../../chat-shell/ui/ShellIcon";

/** The line above one terminal in the chat layout: what runs in it and who started it. */
export function TerminalHead({ name, who, icon, onSplit, onClose, onMenu }: {
  name: string; who: string; icon?: boolean; onSplit?: () => void; onClose: () => void; onMenu?: (x: number, y: number) => void;
}) {
  return (
    <header
      data-terminal-head className="flex h-[34px] shrink-0 items-center gap-2 border-b border-cs-line pl-4 pr-2 font-sans text-[13px] text-cs-text"
      onContextMenu={onMenu ? (event) => { event.preventDefault(); onMenu(event.clientX, event.clientY); } : undefined}
    >
      {icon ? <ShellIcon name="terminal" size={13} className="shrink-0 text-cs-muted" /> : null}
      <p className="min-w-0 flex-1 truncate"><span className="font-medium">{name}</span><span className="text-cs-muted">{icon ? ` ${who}` : `, ${who}`}</span></p>
      {onSplit ? <HeadButton icon={icon ? "split" : "splitRight"} label="Another terminal beside this" size={14} onClick={onSplit} /> : null}
      <HeadButton icon="x" label="Close terminal" size={12} onClick={onClose} />
    </header>
  );
}
