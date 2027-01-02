import { createContext, useContext } from "react";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import type { ChatDrop } from "../model/chatAttach";
import type { ChatState } from "../model/chatGroups";
import type { ShellProject } from "./ChatSidebar";
import type { NewProjectStart } from "./NewProjectDialog";

/** What the chat box and start screen need to know about the rest of the app. */
export type ShellContextValue = {
  projects: readonly ShellProject[];
  projectOf: (cwd: string) => ShellProject | null;
  /** The project a chat is listed under, which need not be the folder it works in. */
  listedIn: (cwd: string, chatId: string) => ShellProject | null;
  chats: readonly SessionSummary[];
  stateOf: (id: string) => ChatState;
  /** Moves an unused chat to a project, or to no project. */
  moveChat: (sessionId: string, path: string | null) => void;
  /** Moves an unused chat without a project to a machine, or to this computer as "". */
  runChatOn: (sessionId: string, environmentId: string) => void;
  addProject: (start?: NewProjectStart) => void;
  /** Points an unused chat at a branch, making its worktree when it has none. */
  chatOnBranch: (sessionId: string, branch: string, create: boolean) => Promise<void>;
  /** Opens another chat on a branch, with a recap of this one or empty. */
  newChatOnBranch: (sessionId: string, branch: string, create: boolean, recap: boolean) => Promise<void>;
  addHarness: () => void;
  /** Opens a web address in a browser tab. */
  openPage: (url: string) => void;
  /** Puts a picture or a quote in the box of the chat used last, starting one when none is open. */
  handToChat: (drop: ChatDrop) => void;
  /** Opens a file in the pane beside the chat, making one when there is none. */
  openBeside: (path: string, sessionId?: string) => void;
  /** The same for a page or document kept in the app. */
  openSaved: (id: string) => void;
  /** Shows the output of a command an agent runs in the terminal dock. */
  showCommand: (sessionId: string, blockId: string, command: string) => void;
  /** Opens a terminal in a folder of another machine and runs a program's sign-in there. */
  signInThere: (cwd: string, command: string) => void;
  /** Another terminal beside this one, in the same tab. */
  splitTerminal: (paneId: string) => void;
  /** Another new chat at the same place. */
  newChatLike: (cwd: string, besides?: string) => void;
  stop: (sessionId: string) => void;
  /** Whether a recap goes to the next agent, and not the chat itself. */
  recapOnly: (sessionId: string, on: boolean) => void;
  /** Sends this chat's history as the next message. */
  sendHistory: (sessionId: string) => void;
};
export const ShellContext = createContext<ShellContextValue | null>(null);
/** Null outside the window, where the older controls stay. */
export const useShell = () => useContext(ShellContext);
