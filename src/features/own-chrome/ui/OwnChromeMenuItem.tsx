import { Check, Globe } from "../../../shared/ui/icons";
import { ownChromeOn, setOwnChrome, useOwnChromeVersion } from "../model/ownChrome";

/** Plus-menu row: this chat works in the Chrome you are signed in to. */
export function OwnChromeMenuItem({ chatId }: { chatId: string }) {
  useOwnChromeVersion();
  const on = ownChromeOn({ harness: "claude", id: chatId });
  return (
    <button
      type="button"
      aria-pressed={on}
      title="Claude acts as you on sites where you are signed in. It needs the Claude extension in Chrome, and Chrome has to be open."
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => setOwnChrome(chatId, !on)}
      className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left text-content hover:bg-content/10"
    >
      <Globe className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px]">Use my Chrome</span>
        <span className="block truncate whitespace-nowrap text-[11px] leading-4 text-content/45">
          With your sign-ins, instead of a browser tab
        </span>
      </span>
      {on ? <Check className="mt-0.5 size-3.5 shrink-0 text-accent" /> : null}
    </button>
  );
}
