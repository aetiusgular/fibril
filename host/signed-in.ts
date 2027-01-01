import { execFile } from "node:child_process";
import type { RemoteProvider } from "../src/features/connections/model/protocol";
import { providerLaunch } from "./process";

type Said = { failed: boolean; out: string };
const ASKS: Partial<Record<RemoteProvider, { args: string[]; read: (said: Said) => boolean | undefined }>> = {
  claude: {
    args: ["auth", "status"],
    // It ends with an error when no one is signed in, and says so in its answer.
    read: ({ out }) => {
      try {
        const { loggedIn } = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)) as { loggedIn?: unknown };
        return typeof loggedIn === "boolean" ? loggedIn : undefined;
      } catch {
        return undefined;
      }
    },
  },
  codex: {
    args: ["login", "status"],
    read: ({ failed, out }) => (/\bnot logged in\b/i.test(out) ? false : failed ? undefined : true),
  },
};

/** Asks the programs that can tell without going online. Nothing of a sign-in is read here. */
export async function signedInHere(
  here: readonly RemoteProvider[],
  resolve: Record<RemoteProvider, () => Promise<{ path: string }>>,
): Promise<Partial<Record<RemoteProvider, boolean>>> {
  const found = await Promise.all(
    here.map(async (provider): Promise<[RemoteProvider, boolean | undefined]> => {
      const ask = ASKS[provider];
      if (!ask) return [provider, undefined];
      try {
        const { path } = await resolve[provider]();
        const launch = await providerLaunch(path, ask.args);
        const said = await new Promise<Said>((done) =>
          execFile(launch.command, launch.args, { timeout: 10_000, maxBuffer: 64 * 1024, windowsHide: true }, (error, out, err) => done({ failed: !!error, out: `${out}\n${err}` })),
        );
        return [provider, ask.read(said)];
      } catch {
        return [provider, undefined];
      }
    }),
  );
  return Object.fromEntries(found.filter(([, said]) => said !== undefined));
}
