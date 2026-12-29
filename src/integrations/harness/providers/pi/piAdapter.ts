import {
  bindPiSession,
  cancelPiTurn,
  compactPiContext,
  forgetPiSession,
  respondPiApproval,
  rewindPiLastTurn,
  sendPiTurn,
  setPiToolAccess,
  steerPiTurn,
  withdrawPiSteer,
  hurryPiSteer,
  stopPiSession,
} from "./pi";
import { refreshPiCatalog } from "./piCatalog";
import { generatePiSessionTitle } from "./piTitle";
import { runPiTextPrompt, stopPiTextPrompt, warmupPiText } from "./piText";
import { registerHarness, type HarnessAdapter } from "../../core/registry";
import { listPiConnectors, listPiSessions, readPiSessionTurns } from "./piFiles";
import { discoverPiSkills } from "./piSkills";

export const piAdapter: HarnessAdapter = {
  id: "pi",
  live: true,
  listMcpServers: listPiConnectors,
  listSessions: listPiSessions,
  readSessionTurns: readPiSessionTurns,
  commands: { discover: ({ cwd }) => discoverPiSkills(cwd) },
  sendTurn: sendPiTurn,
  compactContext: compactPiContext,
  rewindLastTurn: rewindPiLastTurn,
  steerTurn: steerPiTurn,
  withdrawSteer: withdrawPiSteer,
  hurrySteer: hurryPiSteer,
  cancelTurn: cancelPiTurn,
  respondApproval: respondPiApproval,
  setToolAccess: setPiToolAccess,
  stopSession: stopPiSession,
  forgetSession: forgetPiSession,
  bindSession: bindPiSession,
  refreshCatalog: refreshPiCatalog,
  generateTitle: generatePiSessionTitle,
  warmupText: warmupPiText,
  runTextPrompt: runPiTextPrompt,
  stopTextPrompt: stopPiTextPrompt,
};

let registered = false;

export function ensurePiRegistered(): void {
  if (registered) return;
  registerHarness(piAdapter);
  registered = true;
}
