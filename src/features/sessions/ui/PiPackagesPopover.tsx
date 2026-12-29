import { useEffect, useState } from "react";
import { listPiPackages } from "../../../integrations/harness/providers/pi/piFiles";
import type { PopoverAnchor, PopoverDismissReason } from "../../../shared/ui/Popover";
import { OPEN_PLUGINS_SETTINGS_EVENT } from "../../claude-plugins/model/chatPlugins";
import { PlusNotice } from "./PlusNotice";

/** Pi calls its plugins packages. It loads them for every chat, so there is no switch here. */
export function PiPackagesPopover({ anchor, cwd, onDismiss }: { anchor: PopoverAnchor; cwd: string; onDismiss: (reason: PopoverDismissReason) => void }) {
  const [state, setState] = useState<{ names?: string[]; error?: string }>({});
  useEffect(() => {
    let live = true;
    listPiPackages(cwd).then(
      (names) => live && setState({ names }),
      (error: unknown) => live && setState({ error: error instanceof Error ? error.message : String(error) }),
    );
    return () => { live = false; };
  }, [cwd]);
  const { names, error } = state;
  return (
    <PlusNotice
      anchor={anchor}
      title="Plugins"
      rows={names}
      text={error ? `Could not read Pi's packages: ${error}` : !names ? "Reading Pi's packages…" : names.length ? "Pi loads these packages in every chat. Run pi config in a terminal to switch one off." : "Pi has no packages. Run pi install in a terminal to add one."}
      manage="Manage plugins"
      onManage={() => window.dispatchEvent(new Event(OPEN_PLUGINS_SETTINGS_EVENT))}
      onDismiss={onDismiss}
    />
  );
}
