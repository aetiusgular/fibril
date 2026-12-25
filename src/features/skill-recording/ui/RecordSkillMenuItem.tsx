import { CircleDot } from "../../../shared/ui/icons";
import { RECORD_AFTER_A_REPLY } from "../model/skillRecording";
import { PlusRow } from "../../sessions/ui/PlusMenu";

/** Plus-menu row that opens the "Record a skill" dialog. */
export function RecordSkillMenuItem({
  disabled,
  hint,
  onOpen,
}: {
  disabled: boolean;
  hint: string;
  onOpen: () => void;
}) {
  return <PlusRow icon={<CircleDot />} label="Record a skill" hint={hint} disabled={disabled} end={hint === RECORD_AFTER_A_REPLY ? "After a reply" : undefined} onClick={onOpen} />;
}
