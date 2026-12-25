import { Globe } from "../../../shared/ui/icons";
import { PlusRow } from "../../sessions/ui/PlusMenu";

/** Plus-menu row that opens the per-chat connector switches. */
export function ConnectorsMenuItem({
  offCount,
  onOpen,
}: {
  /** Servers switched off for this chat. */
  offCount: number;
  onOpen: () => void;
}) {
  return (
    <PlusRow
      icon={<Globe />}
      label="Connectors"
      hint="Turn MCP servers off for this chat"
      end={offCount > 0 ? `${offCount} off` : undefined}
      opens
      onClick={onOpen}
    />
  );
}
