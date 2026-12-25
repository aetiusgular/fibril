import { Globe } from "../../../shared/ui/icons";
import { PlusRow } from "../../sessions/ui/PlusMenu";
import type { ResearchMenuState } from "../model/visibility";

/**
 * Plus-menu row for research mode. With no search tool in the chat it turns
 * nothing on and opens Settings, Connectors instead.
 */
export function ResearchMenuItem({
  state,
  active,
  onToggle,
  onOpenConnectors,
}: {
  state: Exclude<ResearchMenuState, "hidden">;
  active: boolean;
  onToggle: () => void;
  onOpenConnectors: () => void;
}) {
  if (state === "no-search")
    return (
      <PlusRow
        data-research-menu="no-search"
        icon={<Globe className="text-content/35" />}
        label={<span className="text-content/60">Research</span>}
        hint="No search tool in this chat. Add a search connector in Settings, Connectors"
        end="Connectors"
        opens
        onClick={onOpenConnectors}
      />
    );
  return (
    <PlusRow
      data-research-menu="ready"
      icon={<Globe className="text-teal-300/80" />}
      label="Research"
      hint="Search the web and write a cited report"
      checked={active}
      onClick={onToggle}
    />
  );
}
