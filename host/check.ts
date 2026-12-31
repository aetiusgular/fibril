import { spawn } from "node:child_process";

const CHECK_TIMEOUT_MS = 60_000;

/**
 * Whether a command, run in the project's folder, ends with 0. Its words are
 * for nobody. Nothing it started stays: not after it ended, and not when
 * `stop` says that the program closes, which counts as a no.
 */
export function checkPasses(command: string, cwd: string, timeout = CHECK_TIMEOUT_MS, stop?: AbortSignal): Promise<boolean> {
  return new Promise((resolve, reject) => {
    if (stop?.aborted) return resolve(false);
    const windows = process.platform === "win32";
    // Its own group, so that what it started ends with it.
    const child = spawn(command, { shell: true, cwd, stdio: "ignore", detached: !windows, windowsHide: true });
    const kill = () => {
      try {
        if (windows || !child.pid) child.kill("SIGKILL");
        else process.kill(-child.pid, "SIGKILL");
      } catch {
        /* It ended just now. */
      }
    };
    const done = () => {
      clearTimeout(timer);
      stop?.removeEventListener("abort", kill);
    };
    const timer = setTimeout(() => {
      done();
      kill();
      reject(new Error(`The check before the run did not end within ${Math.round(timeout / 1000)} seconds.`));
    }, timeout);
    stop?.addEventListener("abort", kill);
    child.once("error", (reason) => {
      done();
      reject(new Error(`The check before the run could not start: ${reason.message}`));
    });
    child.once("exit", (code) => {
      done();
      kill();
      resolve(code === 0);
    });
  });
}
