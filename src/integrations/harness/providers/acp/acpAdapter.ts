import { registerHarness, type HarnessAdapter } from "../../core/registry";
import { bindAcpAgentSession, cancelAcpAgentTurn, forgetAcpAgentSession, respondAcpAgentApproval, sendAcpAgentTurn, stopAcpAgentSession } from "./acpAgent";
import { publishAgents } from "./acpAgents";

export const acpAdapter: HarnessAdapter = {
  id: "acp",
  live: true,
  sendTurn: sendAcpAgentTurn,
  // ACP has no message for adding to a turn that is running, so it queues.
  canSteer: false,
  steerTurn: async () => { throw new Error("This agent takes a message only between turns."); },
  cancelTurn: cancelAcpAgentTurn,
  respondApproval: respondAcpAgentApproval,
  stopSession: stopAcpAgentSession,
  forgetSession: forgetAcpAgentSession,
  bindSession: bindAcpAgentSession,
  refreshCatalog: async () => publishAgents(),
};

let registered = false;
export function ensureAcpRegistered(): void {
  if (registered) return;
  registerHarness(acpAdapter);
  registered = true;
  publishAgents();
}
