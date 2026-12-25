import { Wrench } from "../../../shared/ui/icons";
import { PlusRow } from "../../sessions/ui/PlusMenu";

/** Plus-menu row that opens the per-chat tool rules. */
export function ToolAccessMenuItem({
  ruleCount,
  onOpen,
}: {
  /** Rules in effect for this chat. */
  ruleCount: number;
  onOpen: () => void;
}) {
  return (
    <PlusRow
      icon={<Wrench />}
      label="Tool access"
      hint="Allow or block tools in this chat"
      end={ruleCount > 0 ? `${ruleCount} ${ruleCount === 1 ? "rule" : "rules"}` : undefined}
      opens
      onClick={onOpen}
    />
  );
}
