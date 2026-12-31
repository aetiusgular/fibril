import type { HarnessEvent, SteerTurnInput } from "../../../integrations/harness/core/types";
import { dequeueQueuedMessage, type QueuedMessage, type Session } from "./session";

/** What the agent of a chat can do with a message that waits. */
export type WaitingAgent = {
  /** Gives it to the running turn. Resolved once the agent has it. */
  steer(input: SteerTurnInput): Promise<void>;
  /** Takes it back before it was read. Agents with this report `message.read`. */
  withdraw?(sessionId: string, messageId: string): Promise<boolean>;
  /** Has it read now, while the work goes on. False when this agent has to be stopped for it. */
  hurry?(sessionId: string, messageId: string): Promise<boolean>;
};

export type WaitingPorts = {
  session(id: string): Session | undefined;
  update(id: string, change: (session: Session) => Session): void;
  /** Undefined when the agent takes a message only between turns. */
  agent(session: Session): WaitingAgent | undefined;
  /** The message as the agent gets it. */
  prepare(session: Session, message: QueuedMessage): Promise<Omit<SteerTurnInput, "messageId">>;
  /** Tells the chat that the agent has read it, in order with what else the agent said. */
  read(id: string, messageId: string): void;
  /** Ends the turn and leaves the queue going: its first message starts the next turn. */
  stop(id: string): void | Promise<unknown>;
  /** A message is no longer on its way to the agent, so the queue can go on. */
  given?(id: string): void;
};

const change = (messageId: string, patch: Partial<QueuedMessage>) => (session: Session): Session => ({
  ...session,
  queuedMessages: session.queuedMessages?.map((message) => (message.id === messageId ? { ...message, ...patch } : message)),
});

/** Nothing is with an agent whose turn is over. */
export function settleWaiting(session: Session): Session {
  if (!session.queuedMessages?.some((message) => message.handed || message.soon)) return session;
  return { ...session, queuedMessages: session.queuedMessages.map(({ handed: _handed, soon: _soon, ...message }) => message) };
}

/** A step of the work has ended: the agent reads what it was given before it takes the next. */
export const endsStep = (event: HarnessEvent) =>
  event.type === "tool.updated" && /^(completed|failed|error|cancelled)/.test(event.status ?? "");

/** What the person does to a waiting message: null takes it out, `hold` keeps it back while it is edited. */
export type WaitingEdit = { text?: string; names?: string[]; hold?: boolean } | null;

export function editWaiting(session: Session, messageId: string, edit: WaitingEdit): Session {
  if (!edit) return dequeueQueuedMessage(session, messageId);
  const { text, names, hold } = edit;
  // Written anew by the person, it is the person's. One that names a model starts a turn of its own.
  const anew = text !== undefined && text !== session.queuedMessages?.find(({ id }) => id === messageId)?.text;
  return {
    ...change(messageId, { ...(text === undefined ? {} : { text, names }), ...(anew ? { automatic: undefined } : {}), ...(names?.length ? { soon: undefined } : {}), handed: undefined, error: undefined })(session),
    editingQueuedMessageId: hold
      ? messageId
      : session.editingQueuedMessageId === messageId
        ? undefined
        : session.editingQueuedMessageId,
  };
}

/**
 * Messages sent while an agent works, in the app and on a machine. They wait
 * in the chat's queue. One that is meant for the running turn goes to the
 * agent at once when it can be taken back and its reading is reported, and at
 * the next break of the work otherwise. One the turn never reads starts the
 * next one.
 */
export class WaitingMessages {
  private giving = new Map<string, Promise<boolean>>();
  constructor(private ports: WaitingPorts) {}

  /** It is on its way to the agent, so nothing else may send it. */
  isGiving(messageId?: string): boolean {
    return messageId !== undefined && this.giving.has(messageId);
  }

  private find(id: string, messageId: string) {
    const session = this.ports.session(id);
    const message = session?.queuedMessages?.find((entry) => entry.id === messageId);
    return session && message ? { session, message } : undefined;
  }

  /** Gives the agent what it may have now. `atBreak`: a step of its work has just ended. */
  give(id: string, atBreak = false): void {
    const session = this.ports.session(id);
    if (!session?.busy) return;
    const agent = this.ports.agent(session);
    // An agent that only waits for what runs in the background has a break already.
    if (!agent || !(agent.withdraw || atBreak || session.backgroundTasks?.length)) return;
    for (const message of session.queuedMessages ?? []) {
      if (!message.soon || message.handed || session.editingQueuedMessageId === message.id) continue;
      void this.hand(id, message.id, agent);
    }
  }

  private hand(id: string, messageId: string, agent: WaitingAgent): Promise<boolean> {
    const found = this.find(id, messageId);
    if (!found || this.giving.has(messageId)) return Promise.resolve(false);
    // Known before `update` below makes somebody ask.
    this.giving.set(messageId, Promise.resolve(false));
    const work = this.bring(id, messageId, agent, found);
    this.giving.set(messageId, work);
    return work;
  }

  private async bring(id: string, messageId: string, agent: WaitingAgent, found: { session: Session; message: QueuedMessage }): Promise<boolean> {
    this.ports.update(id, change(messageId, { handed: true, error: undefined }));
    try {
      const input = await this.ports.prepare(found.session, found.message);
      // The turn ended meanwhile, and the message went out with the next one or waits again.
      if (!this.ports.session(id)?.busy || !this.find(id, messageId)?.message.handed) return false;
      await agent.steer({ ...input, messageId });
      if (!agent.withdraw) this.ports.read(id, messageId);
      return true;
    } catch (reason) {
      console.debug("[fibril] the turn did not take a message", reason);
      // It stays in line for the next break, or for when the turn ends.
      this.ports.update(id, change(messageId, { handed: undefined }));
      return false;
    } finally {
      this.giving.delete(messageId);
      this.ports.given?.(id);
    }
  }

  /** Changes a waiting message, also one the agent has. False when it has been read. */
  async edit(id: string, messageId: string, edit: WaitingEdit): Promise<boolean> {
    if (!(await this.takeBack(id, messageId, (session) => editWaiting(session, messageId, edit)))) return false;
    this.give(id);
    return true;
  }

  /** False when the agent has read it, or is about to. */
  private async takeBack(id: string, messageId: string, then: (session: Session) => Session): Promise<boolean> {
    const found = this.find(id, messageId);
    if (!found) return false;
    if (!found.message.handed) {
      this.ports.update(id, then);
      return true;
    }
    const agent = this.ports.agent(found.session);
    if (this.giving.has(messageId) || !agent?.withdraw) return false;
    if (!(await agent.withdraw(id, messageId).catch(() => false))) return false;
    this.ports.update(id, (session) => then(change(messageId, { handed: undefined })(session)));
    return true;
  }

  /**
   * "Send now". An agent that can put its work into the background reads the
   * message at once and the work goes on. Any other is stopped for it.
   */
  async sendNow(id: string, messageId: string): Promise<void> {
    const found = this.find(id, messageId);
    if (!found?.session.busy) return;
    const agent = this.ports.agent(found.session);
    if (agent?.hurry && (found.message.intent ?? "default") === "default" && !found.message.research) {
      // Pressed while the message is still on its way to the agent.
      if (await this.giving.get(messageId)) {
        if (!this.find(id, messageId)) return;
      } else if (!this.find(id, messageId)?.message.handed) {
        this.ports.update(id, change(messageId, { soon: true }));
        if (!(await this.hand(id, messageId, agent))) return;
      }
      if (await agent.hurry(id, messageId)) return;
    }
    const first = (session: Session): Session => {
      const message = session.queuedMessages?.find((entry) => entry.id === messageId);
      if (!message) return session;
      return {
        ...editWaiting(session, messageId, {}),
        queueStatus: "active",
        queuedMessages: [{ ...message, stopped: true, error: undefined }, ...session.queuedMessages!.filter((entry) => entry !== message)],
      };
    };
    if (await this.takeBack(id, messageId, first)) await this.ports.stop(id);
  }
}
