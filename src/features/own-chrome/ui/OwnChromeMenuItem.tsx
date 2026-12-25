import { Globe } from "../../../shared/ui/icons";
import type { HarnessId } from "../../sessions/model/session";
import { PlusRow } from "../../sessions/ui/PlusMenu";
import { ownChromeOn, setOwnChrome, useOwnChromeVersion } from "../model/ownChrome";

/** Plus-menu row: this chat works in the Chrome you are signed in to. */
export function OwnChromeMenuItem({ chatId, harness }: { chatId: string; harness: HarnessId }) {
  useOwnChromeVersion();
  const on = ownChromeOn({ harness, id: chatId });
  return (
    <PlusRow
      icon={<Globe />}
      label="Use my Chrome"
      hint={harness === "pi"
        ? "Pi works on sites where you are signed in. Reading pages and searching the web go through without asking, clicking and typing follow this chat's access. It needs the Claude extension in Chrome and the claude-in-chrome connection in Pi."
        : "Claude acts as you on sites where you are signed in, instead of in a browser tab. It needs the Claude extension in Chrome, and Chrome has to be open."}
      checked={on}
      onClick={() => setOwnChrome(chatId, !on)}
    />
  );
}
