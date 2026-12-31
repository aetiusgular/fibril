import { useCallback, useEffect, useRef, useState } from "react";
import { remoteSessionFor } from "../connections/model/connections";
import { parseRemotePath } from "../connections/model/remoteProjects";
import { askMachine, OldProgram } from "../source-control/model/askMachine";
import type { KeyRequest } from "./keyAsk";

const EVERY_MS = 5_000;
const OLD_MS = 10 * 60_000;

/** The keys that an agent on a machine asks for, and how to take a card away there. None for a chat on this computer. */
export function useKeyRequestsThere(chat: string, cwd = ""): [readonly KeyRequest[], (id: string) => void] {
  const environmentId = parseRemotePath(cwd)?.environmentId;
  const [open, setOpen] = useState<readonly KeyRequest[]>([]);
  /** Answered here. The machine may not have heard it yet. */
  const done = useRef(new Set<string>());
  const drop = useCallback((id: string) => {
    done.current.add(id);
    setOpen((now) => now.filter((one) => one.id !== id));
    if (environmentId) void askMachine(environmentId, "keys", "keys.answered", { id }).catch(() => undefined);
  }, [environmentId]);
  useEffect(() => {
    setOpen([]);
    if (!environmentId) return;
    let gone = false;
    let timer: number | undefined;
    const look = async () => {
      let next = EVERY_MS;
      const sessionId = remoteSessionFor(chat);
      if (sessionId && !document.hidden) {
        try {
          const found = await askMachine<KeyRequest[]>(environmentId, "keys", "keys.list", { sessionId });
          if (gone) return;
          for (const { id } of found) if (done.current.has(id)) drop(id);
          const left = found.filter(({ id }) => !done.current.has(id));
          setOpen((now) => (JSON.stringify(now) === JSON.stringify(left) ? now : left));
        } catch (reason) {
          if (reason instanceof OldProgram) next = OLD_MS;
        }
      }
      if (!gone) timer = window.setTimeout(() => void look(), next);
    };
    void look();
    return () => { gone = true; window.clearTimeout(timer); };
  }, [chat, environmentId, drop]);
  return [open, drop];
}
