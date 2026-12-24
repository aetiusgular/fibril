import type { Session } from "../../sessions/model/session";
import { chatSwitch, useChatSwitchVersion } from "../model/chatSwitch";
import {
  answerRequest,
  chatGrants,
  computerUseStatus,
  pendingFor,
  useComputerUseVersion,
} from "../model/client";
import { ApprovalCard } from "./ApprovalCard";
import { PermissionCard } from "./PermissionCard";

/**
 * The agent's open requests for this chat, one card each, over the chat's
 * pane. Nothing is granted until you click Allow. An agent that stopped waiting
 * has ended its turn by then, so it is told to go on.
 */
export function ComputerUseCards({ session, onSend }: { session: Session; onSend?: (text: string) => void }) {
  useComputerUseVersion();
  useChatSwitchVersion();
  const requests = pendingFor(session.id);
  const sw = chatSwitch(session.id);
  const allowed = computerUseStatus().permissions;
  // Only a chat with an app needs them.
  const blocked = sw.on && chatGrants(session.id).length > 0 && allowed && !(allowed.accessibility && allowed.screenRecording) ? allowed : null;
  if (requests.length === 0 && !blocked) return null;
  return (
    <div
      className="pointer-events-none absolute inset-x-3 bottom-28 z-30 flex flex-col items-end gap-2"
      data-computer-use-cards
    >
      {blocked && requests.length === 0 ? <PermissionCard permissions={blocked} /> : null}
      {requests.map((request) => (
        <ApprovalCard
          key={request.requestId}
          app={request.resolved}
          reason={request.reason}
          refusal={request.refusal}
          session={session}
          withoutVision={sw.withoutVision}
          onAllow={async () => {
            const waits = session.busy;
            const failed = await answerRequest(request, true, session.harness);
            if (!failed && !waits) onSend?.(`You may use ${request.resolved?.name ?? request.app} now. Go on.`);
            return failed;
          }}
          onDeny={() => answerRequest(request, false, session.harness)}
        />
      ))}
    </div>
  );
}
