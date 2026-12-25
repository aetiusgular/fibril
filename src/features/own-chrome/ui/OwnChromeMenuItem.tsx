import { Globe } from "../../../shared/ui/icons";
import { HARNESS_TITLE, type HarnessId } from "../../sessions/model/session";
import { PlusRow } from "../../sessions/ui/PlusMenu";
import { canUseOwnChrome, ownChromeOn, setOwnChrome, useOwnChromeVersion } from "../model/ownChrome";

/** Plus-menu row: this chat works in the Chrome you are signed in to. */
export function OwnChromeMenuItem({ chatId, harness }: { chatId: string; harness: HarnessId }) {
  useOwnChromeVersion();
  const can = canUseOwnChrome(harness);
  const on = ownChromeOn({ harness, id: chatId });
  return (
    <PlusRow
      icon={<Globe />}
      label="Use my Chrome"
      hint={!can ? `${HARNESS_TITLE[harness]} cannot work in your Chrome` : harness === "pi"
        ? "Pi works on sites where you are signed in. Reading pages and searching the web go through without asking, clicking and typing follow this chat's access. It needs the Claude extension in Chrome and the claude-in-chrome connection in Pi."
        : "Claude acts as you on sites where you are signed in, instead of in a browser tab. It needs the Claude extension in Chrome, and Chrome has to be open."}
      checked={on}
      disabled={!can}
      end={can ? undefined : "Not available"}
      onClick={() => setOwnChrome(chatId, !on)}
    />
  );
}
