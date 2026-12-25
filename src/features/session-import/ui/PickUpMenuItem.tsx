import { Terminal } from "../../../shared/ui/icons";
import { PlusRow } from "../../sessions/ui/PlusMenu";
import { HARNESS_TITLE, type HarnessId } from "../../sessions/model/session";

/** #45: plus-menu row that opens the harness's own sessions for this folder. */
export function PickUpMenuItem({
  harness,
  onOpen,
}: {
  harness: HarnessId;
  onOpen: () => void;
}) {
  return (
    <PlusRow
      icon={<Terminal />}
      label="Pick up a session"
      hint={`Continue a ${HARNESS_TITLE[harness]} session from the terminal`}
      opens
      onClick={onOpen}
    />
  );
}
