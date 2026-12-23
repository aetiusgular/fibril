import { headlessChildBackend } from "../src/integrations/harness/core/child";

/**
 * Takes the place of `@tauri-apps/api/core` in the host program (an alias in
 * `build.mjs` and `vitest.config.ts`). Code shared with the desktop app asks the
 * app for things such as "does this path lie in the project"; here the host's
 * own backend answers, on the machine where the agents run.
 */
export const isTauri = () => false;

export function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const backend = headlessChildBackend();
  return backend
    ? backend.invoke<T>(command, args)
    : Promise.reject(new Error(`${command} is not available on this machine`));
}

export const convertFileSrc = (path: string) => path;
