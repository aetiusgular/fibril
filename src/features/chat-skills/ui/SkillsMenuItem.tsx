import { WandSparkles } from "../../../shared/ui/icons";
import { PlusRow } from "../../sessions/ui/PlusMenu";

/** Plus-menu row that opens the per-chat skill switches. */
export function SkillsMenuItem({
  offCount,
  onOpen,
}: {
  /** Skills switched off for this chat. */
  offCount: number;
  onOpen: () => void;
}) {
  return (
    <PlusRow
      icon={<WandSparkles />}
      label="Skills"
      hint="Turn skills off for this chat"
      end={offCount > 0 ? `${offCount} off` : undefined}
      opens
      onClick={onOpen}
    />
  );
}
