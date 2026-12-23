import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { refreshRemoteMachines } from "../model/connections";
import type { RemoteMachine, SshSetup } from "../model/protocol";

const POLL_MS = 350;
type Wish =
  | { target: string; port: number | null }
  | { machine: RemoteMachine; update?: boolean };

/**
 * Setting a machine up, reconnecting to one or updating its program. All of it
 * runs over SSH in the app's own process; this follows it and passes on what
 * SSH asks. Closing the settings ends it.
 */
export function useMachineSetup(onDone: (machine: RemoteMachine, wish: Wish) => void) {
  const [wish, setWish] = useState<Wish | null>(null);
  const [jobId, setJobId] = useState<string>();
  const [job, setJob] = useState<SshSetup>();
  const [error, setError] = useState("");
  const [answering, setAnswering] = useState(false);
  const current = useRef<string | undefined>(undefined);
  const begun = useRef(false);
  const alive = useRef(true);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (current.current) void invoke("remote_ssh_cancel", { jobId: current.current }).catch(() => undefined);
    };
  }, []);

  const end = useCallback(() => {
    current.current = undefined;
    begun.current = false;
    setJobId(undefined);
    setJob(undefined);
    setWish(null);
  }, []);
  useEffect(() => {
    if (!jobId || !wish) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await invoke<SshSetup>("remote_ssh_poll", { jobId });
        if (stopped) return;
        setJob(next);
        if (next.done) {
          end();
          if (next.error) setError(next.error);
          else if (next.machine) {
            refreshRemoteMachines();
            done.current(next.machine, wish);
          }
          return;
        }
      } catch (reason) {
        if (stopped) return;
        void invoke("remote_ssh_cancel", { jobId }).catch(() => undefined);
        end();
        setError(String(reason));
        return;
      }
      timer = setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [jobId, wish, end]);
  useEffect(() => setAnswering(false), [job?.prompt?.id]);

  const begin = async (next: Wish) => {
    if (begun.current) return;
    begun.current = true;
    setWish(next);
    setError("");
    setJob(undefined);
    try {
      const id = "machine" in next
        ? await invoke<string>("remote_ssh_reconnect", { machineId: next.machine.id, ...(next.update ? { upgrade: true } : {}) })
        : await invoke<string>("remote_ssh_begin", { target: next.target, name: "", port: next.port });
      if (!alive.current) {
        await invoke("remote_ssh_cancel", { jobId: id });
        return;
      }
      current.current = id;
      setJobId(id);
    } catch (reason) {
      end();
      setError(String(reason));
    }
  };
  /** Answers what SSH asks. The answer goes to it and is kept nowhere here. */
  const answer = async (text: string) => {
    if (!jobId || !job?.prompt || answering) return;
    setAnswering(true);
    setError("");
    try {
      await invoke("remote_ssh_answer", { jobId, promptId: job.prompt.id, answer: text });
    } catch (reason) {
      setError(String(reason));
      setAnswering(false);
    }
  };
  const cancel = () => {
    if (jobId) void invoke("remote_ssh_cancel", { jobId }).catch((reason) => setError(String(reason)));
  };
  return { wish, job, error, setError, answering, busy: wish !== null, begin, answer, cancel };
}
