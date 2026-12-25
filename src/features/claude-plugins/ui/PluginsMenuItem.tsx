import { SquarePlus } from "../../../shared/ui/icons";
import { PlusRow } from "../../sessions/ui/PlusMenu";

/** Plus-menu row that opens the per-chat plugin switches. Claude Code only. */
export function PluginsMenuItem({
  offCount,
  onOpen,
}: {
  /** Plugins switched off for this chat. */
  offCount: number;
  onOpen: () => void;
}) {
  return (
    <PlusRow
      icon={<SquarePlus />}
      label="Plugins"
      hint="Turn Claude Code plugins off for this chat"
      end={offCount > 0 ? `${offCount} off` : undefined}
      opens
      onClick={onOpen}
    />
  );
}
