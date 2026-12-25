import { pickFolders } from "../../../platform/tauri/fs";
import { FolderPlus } from "../../../shared/ui/icons";
import { PlusRow } from "../../sessions/ui/PlusMenu";

/** Plus-menu row that opens the folder picker. */
export function AddFolderMenuItem({
  onOpen,
  onPicked,
  missing,
}: {
  /** Why it cannot be used with this agent. */
  missing?: string;
  /** The picker is about to open; close the menu. */
  onOpen: () => void;
  /** Folders chosen, empty when the picker was cancelled. */
  onPicked: (dirs: string[]) => void;
}) {
  return (
    <PlusRow
      icon={<FolderPlus />}
      label="Add folder"
      hint={missing ?? "Give the agent another folder to work in"}
      disabled={!!missing}
      end={missing && "Not available"}
      onClick={() => {
        onOpen();
        void pickFolders("Add folders", { action: "Add" }).then(onPicked, () => onPicked([]));
      }}
    />
  );
}
