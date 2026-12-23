import { existsSync, readFileSync } from "node:fs";
import { version } from "../package.json";

/** Fibril's own, so that a host made by another project can run beside it. */
export const DEFAULT_PORT = 17374;

/**
 * Which build of the host this is: the app's version and what is in it. The app
 * compares it with the one it carries. From source there is only the version.
 */
export const program: string = (() => {
  const file = new URL("./program.json", import.meta.url);
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")).program as string) : version;
  } catch {
    return version;
  }
})();
