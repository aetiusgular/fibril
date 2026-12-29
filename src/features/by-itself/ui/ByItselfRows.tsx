import { Clock, RotateCcw } from "../../../shared/ui/icons";
import type { ByItself } from "../../sessions/model/session";
import { PlusRow } from "../../sessions/ui/PlusMenu";

/** Plus-menu rows: what this chat may do while nobody is there. */
export function byItselfRows({ value, offered, onChange }: {
  value?: ByItself;
  offered: readonly (keyof ByItself)[];
  onChange: (change: ByItself) => void;
}) {
  const row = (key: keyof ByItself, icon: React.ReactNode, label: string, hint: string) =>
    offered.includes(key) ? (
      <PlusRow key={key} icon={icon} label={label} hint={hint} checked={!!value?.[key]} onClick={() => onChange({ [key]: !value?.[key] })} />
    ) : null;
  return [
    row("limit", <Clock />, "Go on after a usage limit", "Once the limit has reset, the chat continues by itself. After three tries in a row without a finished turn it stops"),
    row("restart", <RotateCcw />, "Go on after a restart", "If the machine or its program starts again in the middle of a turn, the agent is told so, looks at what was done and continues"),
  ];
}
