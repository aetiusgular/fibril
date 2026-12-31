import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  configureChildBackend,
  acquireHarnessBridge,
} from "../src/integrations/harness/core/child";
import { HostChildBackend } from "./child-backend";
import { HostStore } from "./store";
import { acquireHostOwner } from "./owner";
import { HostEngine, LONGEST_MESSAGE } from "./engine";
import { HostGoOn } from "./go-on";
import { HostPhone } from "./phone";
import { HostFeatures } from "./features";
import { HostOrchestrator } from "./orchestrator";
import { HostTasks } from "./tasks";
import { hostProviders } from "./providers";
import { hostCli, runAppCli } from "./app-access-cli";
import { createHostServer } from "./server";
import {
  REMOTE_PROVIDERS,
  type RemoteProvider,
} from "../src/features/connections/model/protocol";
import { connectionInfo, installService, uninstallService } from "./service";
import { version } from "../package.json";
import { DEFAULT_PORT, program } from "./program";
import { protectWindowsDirectory } from "./windows";

// The host's own files are for its owner only. What it makes for the person,
// and what agents make, gets the mask the person has: see `serve`.
const inherited = process.umask(0o077);
// npm-based providers can launch Node subprocesses without a separate Node
// installation. Keep the packaged runtime first in the host's own PATH.
process.env.PATH = [dirname(process.execPath), process.env.PATH ?? ""].join(
  delimiter,
);
const args = process.argv.slice(2);
const command = args[0] ?? "help";
const option = (name: string, fallback: string): string => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return fallback;
  if (!args[i + 1] || args[i + 1].startsWith("--"))
    throw new Error(`Missing --${name} value`);
  return args[i + 1];
};
/** What follows the command, without the options. */
const words = () => args.slice(1).filter((word, at, all) => !word.startsWith("--") && !all[at - 1]?.startsWith("--"));
const ownMask = (): string => {
  const given = option("umask", "");
  return /^[0-7]{3,4}$/.test(given) ? given : inherited.toString(8).padStart(4, "0");
};
const directory = resolve(
  option("data-dir", join(homedir(), ".fibril-host")),
);
const port = Number(option("port", String(DEFAULT_PORT)));
const statePath = join(directory, "running.json");
type Running = { pid: number; port: number; secret: string };
const readRunning = (): Running | undefined => {
  if (!existsSync(statePath)) return;
  return JSON.parse(readFileSync(statePath, "utf8")) as Running;
};
const OLDER = "The running host program did not take this. It may be from before this command. Start it again";
const lifecycle = async (state: Running, action: "status" | "stop" | "idle" | "tasks" | "run" | "send", more: { task?: string; chat?: string; text?: string } = {}) => {
  const response = await fetch(`http://127.0.0.1:${state.port}/lifecycle`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${state.secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action, ...more }),
    signal: AbortSignal.timeout(5_000),
  }).catch((reason: Error) => {
    // An older program hangs up on a body that is longer than it expects.
    throw action === "send" && reason instanceof TypeError ? new Error(OLDER) : reason;
  });
  if (response.status === 400 && action === "send") throw new Error(OLDER);
  if (!response.ok) throw new Error("Could not verify the running host");
  return (await response.json()) as { running?: number; waits?: boolean; tasks?: { id: string; name: string; when: string }[]; error?: string };
};

/** Decoded once it is whole: a letter of several bytes can come in two pieces. */
async function readText(stream: AsyncIterable<unknown>, most: number): Promise<string> {
  const pieces: Buffer[] = [];
  let size = 0;
  for await (const piece of stream) {
    pieces.push(Buffer.from(piece as Uint8Array));
    size += pieces[pieces.length - 1].length;
    if (size > most) throw new Error("The message is too long");
  }
  return Buffer.concat(pieces).toString("utf8");
}

async function main() {
  if (command === "app" || command === "control") {
    process.exitCode = await runAppCli(args.slice(1), command === "app");
    return;
  }
  if (command === "--version") {
    console.log(version);
    return;
  }
  if (command === "program") {
    console.log(program);
    return;
  }
  if (command === "help" || command === "--help") {
    console.log(`Fibril Host ${version}: runs Fibril's chats on this machine
  serve                 Run in foreground on 127.0.0.1
  start                 Run detached from this terminal
  service install       Install/start the persistent user service
  service uninstall     Stop the host and remove its service; keeps data
  connection-info       Print the running host's port (JSON)
  status                Check the running host
  idle                  Succeed when no chat is running
  task list             The scheduled tasks here, with their IDs
  task run <name|id>    Start one now, as it is. Exits with 75 when it or its chat is busy
  chat send <name|id>   Send the text on stdin to a chat, marked as automatic. It
                        waits in line while the chat is busy, and answers no
                        question and no approval
  app ACTION            For an agent whose turn runs: see app --help
  control ACTION        For the lead agent of an orchestration: see control --help
  program               Print which build this is
  stop                  Stop the host and interrupt its running turns
  pair --name <device>  Issue a device credential (shown once)
  devices               List paired devices
  revoke <device-id>    Revoke a device credential
Options: --data-dir <directory> --port <port> (default ${DEFAULT_PORT})
Connect another computer using an SSH forward to the loopback port.`);
    return;
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid port");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (process.platform === "win32") await protectWindowsDirectory(directory);
  else chmodSync(directory, 0o700);
  if (command === "connection-info") {
    console.log(JSON.stringify(await connectionInfo(directory)));
    return;
  }
  if (command === "service" && args[1] === "uninstall") {
    const notes = await uninstallService();
    // Also stops a manually started host, or one the service manager left.
    const state = readRunning();
    if (state) {
      await lifecycle(state, "stop").catch(() => undefined);
      for (let i = 0; i < 200 && existsSync(statePath); i++)
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    console.log(
      [
        existsSync(statePath)
          ? "The host service was removed, but the host is still running. Run stop, or end its process."
          : "The host is stopped and will not start automatically.",
        `Sessions, logs and device credentials are kept in ${directory}. Delete that directory only if you want to erase them.`,
        ...notes,
      ].join("\n"),
    );
    return;
  }
  if (command === "service") {
    if (args[1] !== "install")
      throw new Error("Use: service install, or service uninstall");
    console.log(
      JSON.stringify(
        await installService({
          directory,
          port,
          executable: process.execPath,
          entry: fileURLToPath(import.meta.url),
          umask: ownMask(),
        }),
      ),
    );
    return;
  }
  if (command === "idle") {
    const state = readRunning();
    // A host that does not answer has no agent running: they end with it.
    const running = state ? ((await lifecycle(state, "idle").catch(() => undefined))?.running ?? 0) : 0;
    if (running) throw new Error(`${running} ${running === 1 ? "chat is" : "chats are"} running`);
    console.log("No chat is running");
    return;
  }
  if (command === "task") {
    // What follows `run` is a name in one piece. A task takes no words from here.
    const [action, ref, ...more] = words();
    if (action !== "list" && !(action === "run" && ref && !more.length))
      throw new Error('Name a task: task run "<name or ID>", or task list');
    const state = readRunning();
    if (!state) throw new Error("Host is stopped");
    const { tasks, error } = await lifecycle(state, action === "list" ? "tasks" : "run", { task: ref });
    if (error) {
      if (/running already|busy/.test(error)) process.exitCode = 75;
      else throw new Error(error);
      console.error(`Not started: ${error}`);
    } else if (action === "run") console.log("Started");
    else console.log(tasks?.length ? tasks.map(({ id, name, when }) => `${id}  ${when}  ${name}`).join("\n") : "No scheduled tasks");
    return;
  }
  if (command === "chat") {
    const [action, chat, ...more] = words();
    if (action !== "send" || !chat || more.length)
      throw new Error('Name a chat, and give the text on stdin: chat send "<name or ID>" < message.txt');
    if (process.stdin.isTTY) throw new Error("Give the text on stdin, such as: echo \"Lane 2 is done\" | fibril-host chat send ...");
    const state = readRunning();
    if (!state) throw new Error("Host is stopped");
    const text = (await readText(process.stdin, 4 * LONGEST_MESSAGE)).trimEnd();
    const { error, waits } = await lifecycle(state, "send", { chat, text }).catch((reason: Error) => {
      throw reason.name === "TimeoutError" ? new Error("The host did not answer in time. Look in the chat before you send it again: it may be there") : reason;
    });
    if (error) throw new Error(error);
    console.log(waits ? "Waits in line" : "Sent");
    return;
  }
  if (command === "status" || command === "stop") {
    const state = readRunning();
    if (!state) {
      console.log("Host is stopped");
      return;
    }
    await lifecycle(state, command);
    console.log(
      command === "stop"
        ? "Host is stopping"
        : `Host is running (PID ${state.pid}, port ${state.port})`,
    );
    return;
  }
  if (command === "start") {
    const log = openSync(join(directory, "host.log"), "a", 0o600);
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(import.meta.url),
        "serve",
        "--data-dir",
        directory,
        "--port",
        String(port),
        "--umask",
        ownMask(),
      ],
      {
        detached: true,
        windowsHide: true,
        stdio: ["ignore", log, log],
        env: process.env,
      },
    );
    child.unref();
    closeSync(log);
    for (let i = 0; i < (process.platform === "win32" ? 150 : 50); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const state = readRunning();
      if (state && state.pid === child.pid) {
        console.log(
          `Host started on 127.0.0.1:${state.port}. It will continue after this terminal closes.`,
        );
        return;
      }
    }
    throw new Error(`Host did not start. See ${join(directory, "host.log")}`);
  }
  const store = new HostStore(join(directory, "host.db"));
  if (command === "pair") {
    const device = store.issueDevice(option("name", "Desktop"));
    console.log(
      JSON.stringify(
        { ...device, environmentId: store.environmentId },
        null,
        args.includes("--json") ? undefined : 2,
      ),
    );
    store.close();
    return;
  }
  if (command === "devices") {
    console.log(
      JSON.stringify(
        store.db.prepare("SELECT id, name FROM devices").all(),
        null,
        2,
      ),
    );
    store.close();
    return;
  }
  if (command === "revoke") {
    if (!args[1] || args[1].startsWith("--"))
      throw new Error("Provide a device ID to revoke");
    const revoked = store.revokeDevice(args[1]);
    store.close();
    if (!revoked) throw new Error("Device not found");
    console.log("Device revoked");
    return;
  }
  if (command !== "serve") {
    store.close();
    throw new Error("Unknown command; run with --help");
  }
  const releaseOwner = await acquireHostOwner(directory, 4_000);
  const backend = new HostChildBackend();
  let cleanup = () => {
    rmSync(statePath, { force: true });
    store.close();
    releaseOwner();
  };
  try {
    configureChildBackend(backend);
    const release = await acquireHarnessBridge();
    // The host runs for months: a program installed meanwhile is offered too.
    const installed = async (): Promise<RemoteProvider[]> => {
      const found = await Promise.all(
        REMOTE_PROVIDERS.map((provider) =>
          backend.resolve(provider).then(
            () => [provider],
            () => [],
          ),
        ),
      );
      return found.flat();
    };
    const orchestration = new HostOrchestrator(store, hostCli());
    const engine = new HostEngine(store, orchestration.providers(hostProviders));
    backend.environment = (id) => ({ ...engine.access?.environment(id), ...orchestration.env(id) });
    const tasks = new HostTasks(store, engine);
    const goOn = new HostGoOn(store, engine);
    const phone = new HostPhone(store, engine);
    const features = new HostFeatures(store, engine);
    // Last, because it passes on what the others get.
    orchestration.attach(engine);
    tasks.onTrouble = (name) => phone.say("scheduled", `${name} could not run`);
    const secret = randomBytes(32).toString("base64url");
    let stopping = false;
    let stop: () => Promise<void>;
    // A separate local administrative credential cannot be used as a paired
    // client credential, and is never sent to the desktop.
    const server = createHostServer(engine, installed, (request, response) => {
      if (
        request.method !== "POST" ||
        request.headers.origin ||
        request.headers.authorization !== `Bearer ${secret}`
      ) {
        response.writeHead(403).end();
        return;
      }
      // As JSON one character takes up to six bytes.
      void readText(request, 6 * LONGEST_MESSAGE + 1_024).then((body) => {
        try {
          const { action, task, chat, text } = JSON.parse(body) as Record<string, unknown>;
          if (action === "tasks") {
            response.end(JSON.stringify({ tasks: tasks.list().map(({ id, name, enabled, nextRunAt }) => ({ id, name, when: enabled ? new Date(nextRunAt).toISOString() : "paused" })) }));
            return;
          }
          if (action === "run" || action === "send") {
            let error: string | undefined;
            let waits: boolean | undefined;
            try {
              if (action === "run") tasks.runNamed(String(task));
              else ({ waits } = engine.sendAutomatic(String(chat), String(text)));
            } catch (reason) {
              error = reason instanceof Error ? reason.message : String(reason);
            }
            response.end(JSON.stringify({ error, waits }));
            return;
          }
          if (action !== "status" && action !== "stop" && action !== "idle") {
            response.writeHead(400).end();
            return;
          }
          response.end(JSON.stringify(action === "idle" ? { running: engine.runningCount() } : {}));
          if (action === "stop") void stop();
        } catch {
          response.writeHead(400).end();
        }
      }, () => request.destroy());
    }, tasks, phone, orchestration, features);
    stop = async () => {
      if (stopping) return;
      stopping = true;
      tasks.close();
      goOn.close();
      phone.close();
      features.close();
      server.close();
      server.closeAllConnections();
      await orchestration.close();
      await engine.close();
      await backend.close();
      release();
      cleanup();
    };
    // All of the host's own files are in a folder only its owner can open.
    if (process.platform !== "win32") process.umask(parseInt(ownMask(), 8));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", resolve);
    });
    writeFileSync(
      statePath,
      JSON.stringify({ pid: process.pid, port, secret }),
      { mode: 0o600 },
    );
    // Only now: this is the one program here, and it can be reached.
    await orchestration.start();
    goOn.start();
    tasks.look();
    features.start();
    process.once("SIGTERM", () => {
      void stop();
    });
    process.once("SIGINT", () => {
      void stop();
    });
    console.log(
      `Fibril Host ${store.environmentId} listening on 127.0.0.1:${port}`,
    );
    const available = await installed();
    console.log(
      `Providers: ${available.join(", ") || "none found; install and authenticate a supported provider on this host"}`,
    );
    cleanup = () => {
      rmSync(statePath, { force: true });
      store.close();
      releaseOwner();
    };
  } catch (error) {
    await backend.close();
    cleanup();
    throw error;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
