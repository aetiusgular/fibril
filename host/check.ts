import { spawn } from "node:child_process";

const CHECK_TIMEOUT_MS = 60_000;

/** Whether a command, run in the project's folder, ends with 0. Its words are for nobody. */
export function checkPasses(command: string, cwd: string, timeout = CHECK_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const windows = process.platform === "win32";
    // Its own group, so that what it started ends with it.
    const child = spawn(command, { shell: true, cwd, stdio: "ignore", detached: !windows, windowsHide: true });
    const timer = setTimeout(() => {
      try {
        if (windows || !child.pid) child.kill("SIGKILL");
        else process.kill(-child.pid, "SIGKILL");
      } catch {
        /* It ended just now. */
      }
      reject(new Error(`The check before the run did not end within ${Math.round(timeout / 1000)} seconds.`));
    }, timeout);
    child.once("error", (reason) => {
      clearTimeout(timer);
      reject(new Error(`The check before the run could not start: ${reason.message}`));
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}
