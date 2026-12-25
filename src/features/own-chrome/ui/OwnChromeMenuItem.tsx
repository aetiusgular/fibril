import { Globe } from "../../../shared/ui/icons";
import { PlusRow } from "../../sessions/ui/PlusMenu";
import { ownChromeOn, setOwnChrome, useOwnChromeVersion } from "../model/ownChrome";

/** Plus-menu row: this chat works in the Chrome you are signed in to. */
export function OwnChromeMenuItem({ chatId }: { chatId: string }) {
  useOwnChromeVersion();
  const on = ownChromeOn({ harness: "claude", id: chatId });
  return (
    <PlusRow
      icon={<Globe />}
      label="Use my Chrome"
      hint="Claude acts as you on sites where you are signed in, instead of in a browser tab. It needs the Claude extension in Chrome, and Chrome has to be open."
      checked={on}
      onClick={() => setOwnChrome(chatId, !on)}
    />
  );
}
