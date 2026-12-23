import { useSyncExternalStore } from "react";
import { chatsElsewhere, subscribeElsewhere } from "../data/sessionNews";

/** Above the box while this chat works in another window, where a second turn would undo the first. */
export function ElsewhereLine({ sessionId }: { sessionId: string }) {
  const asks = useSyncExternalStore(subscribeElsewhere, chatsElsewhere).get(sessionId);
  return asks === undefined ? null : (
    <div role="status" data-works-elsewhere className="mx-auto w-full max-w-4xl px-3 pb-1 text-[12px] text-content/70">
      {asks
        ? "This chat is waiting for you in another window."
        : "This chat is working in another window. Its answer shows here when it is done."}
    </div>
  );
}
