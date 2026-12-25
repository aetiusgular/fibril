import { useEffect, useRef, type ReactNode } from "react";
import { LAYER } from "../../../shared/lib/layers";
import { Check, ChevronRight } from "../../../shared/ui/icons";
import { Popover, PopoverBeside } from "../../../shared/ui/Popover";

/** Resting on a row this long opens its side menu. */
const HOVER_MS = 120;

/**
 * One line of the plus menu. What it does stands in its tooltip; a row that
 * cannot be used says why, in a word or two at its end or below its name.
 */
export function PlusRow({
  icon,
  label,
  hint,
  end,
  badge,
  checked,
  opens,
  disabled,
  onClick,
  ...rest
}: {
  icon: ReactNode;
  label: ReactNode;
  hint: string;
  /** Something short at the right, such as "2 off". */
  end?: ReactNode;
  badge?: ReactNode;
  /** Set for a row that is on or off. */
  checked?: boolean;
  /** It opens something beside or instead of the menu. */
  opens?: boolean;
  disabled?: boolean;
  onClick: () => void;
  [data: `data-${string}`]: string | undefined;
}) {
  return (
    <button
      type="button"
      {...rest}
      title={hint}
      aria-pressed={checked}
      aria-haspopup={opens ? "dialog" : undefined}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="flex min-h-[30px] w-full items-center gap-2.5 rounded-lg px-2 py-1 text-left text-content hover:bg-content/10 disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span className="grid size-4 shrink-0 place-items-center [&>svg]:size-4">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[13px] leading-[18px]">
          <span className="truncate">{label}</span>
          {badge}
        </span>
        {disabled && !end ? <span className="block text-[11px] leading-4 text-content/45">{hint}</span> : null}
      </span>
      {end ? <span className="shrink-0 text-[11px] leading-4 text-content/45">{end}</span> : null}
      {checked ? <Check className="size-3.5 shrink-0 text-accent" /> : null}
      {opens ? <ChevronRight className="size-3.5 shrink-0 text-content/40" /> : null}
    </button>
  );
}

export function PlusSeparator() {
  return <div role="separator" className="mx-2 my-1 h-px shrink-0 bg-content/10" />;
}

/**
 * A row whose rows stand in a menu beside it, so the plus menu stays short.
 * A single row needs no menu of its own and takes the group's place.
 */
export function PlusGroup({
  id,
  icon,
  label,
  hint,
  width = 220,
  open,
  busy,
  onOpen,
  children,
}: {
  id: string;
  icon: ReactNode;
  label: string;
  hint: string;
  width?: number;
  open: boolean;
  /** Something is open beside one of its rows, which Escape closes first. */
  busy?: boolean;
  onOpen: (open: boolean) => void;
  children: readonly ReactNode[];
}) {
  const row = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const rows = children.filter(Boolean);
  if (rows.length === 0) return null;
  if (rows.length === 1) return <>{rows[0]}</>;
  return (
    <div
      ref={row}
      className={open ? "rounded-lg bg-content/10" : undefined}
      onPointerEnter={(event) => {
        if (event.pointerType !== "mouse" || open) return;
        timer.current = window.setTimeout(() => onOpen(true), HOVER_MS);
      }}
      onPointerLeave={() => window.clearTimeout(timer.current)}
    >
      <PlusRow
        data-plus-group={id}
        icon={icon}
        label={label}
        hint={hint}
        opens
        onClick={() => {
          window.clearTimeout(timer.current);
          onOpen(true);
        }}
      />
      {open ? (
        <Beside level={1}>
          <Popover
            anchor={row}
            width={width}
            onDismiss={() => onOpen(false)}
            dismissOnEscape={!busy}
            ignore="[data-composer-plus]"
            data-composer-plus
            role="group"
            aria-label={label}
            className="p-1.5"
          >
            {rows}
          </Popover>
        </Beside>
      ) : null}
    </div>
  );
}

/** Puts the popover inside it beside its anchor instead of above the plus button. */
export function Beside({ level, children }: { level: number; children: ReactNode }) {
  return <PopoverBeside.Provider value={LAYER.submenu + level - 1}>{children}</PopoverBeside.Provider>;
}

/** A row and what it opens beside itself. */
export function PlusFlyout({
  level,
  open,
  row,
  children,
}: {
  level: number;
  open: boolean;
  row: ReactNode;
  children: (anchor: { current: HTMLDivElement | null }) => ReactNode;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  return (
    <div ref={anchor} className={open ? "rounded-lg bg-content/10" : undefined}>
      {row}
      {open ? <Beside level={level}>{children(anchor)}</Beside> : null}
    </div>
  );
}
