import type { ReactNode } from "react";
import { Settings } from "../../../shared/ui/icons";
import { Popover, type PopoverAnchor, type PopoverDismissReason } from "../../../shared/ui/Popover";

/**
 * What a row of the plus menu opens where the chat's agent has no switches of
 * its own for it. The menu is the same for every agent, so the row stands
 * there and says how things are.
 */
export function PlusNotice({
  anchor,
  title,
  text,
  rows,
  manage,
  onManage,
  onDismiss,
}: {
  anchor: PopoverAnchor;
  title: string;
  text: ReactNode;
  /** Things to show without a switch, such as the packages an agent loads. */
  rows?: readonly string[];
  manage?: string;
  onManage?: () => void;
  onDismiss: (reason: PopoverDismissReason) => void;
}) {
  return (
    <Popover
      anchor={anchor}
      side="top"
      align="start"
      width={300}
      onDismiss={onDismiss}
      data-composer-plus
      role="dialog"
      aria-label={title}
      className="p-1.5"
    >
      <p className="px-2 pb-1 pt-0.5 text-[10px] font-medium uppercase tracking-wide text-content/40">{title}</p>
      {rows?.length ? (
        <ul aria-label={title} className="max-h-[min(280px,40vh)] overflow-y-auto overscroll-contain">
          {rows.map((row) => (
            <li key={row} title={row} className="truncate rounded-lg px-2 py-1.5 text-[13px] text-content">
              {row}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="px-2 py-1 text-[12px] leading-[18px] text-content/60">{text}</p>
      {manage && onManage ? (
        <div className="mt-1 border-t border-content/10 pt-1">
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={onManage}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-content/65 hover:bg-content/10 hover:text-content"
          >
            <Settings className="size-3.5 shrink-0" />
            {manage}
          </button>
        </div>
      ) : null}
    </Popover>
  );
}
