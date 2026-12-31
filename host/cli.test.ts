import { expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer, type AddressInfo } from "node:net";
import {
  mkdtempSync,
  existsSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const exec = promisify(execFile);

/** Gives the text on stdin, as a script would. */
const send = (cli: string, directory: string, port: number, words: string[], text: string) =>
  new Promise<{ code: number | null; out: string; error: string }>((resolve) => {
    const child = execFile(process.execPath, [cli, "chat", "send", ...words, "--data-dir", directory, "--port", String(port)], { timeout: 10_000 }, (_failed, out, error) => resolve({ code: child.exitCode, out, error }));
    child.stdin!.on("error", () => {});
    child.stdin!.end(text);
  });

it(
  "starts detached, authenticates a device, revokes it, and stops independently of the launcher",
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "fibril-cli-test-"));
    const probe = createServer();
    await new Promise<void>((resolve, reject) => {
      probe.once("error", reject);
      probe.listen(0, "127.0.0.1", resolve);
    });
    const port = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const cli = resolve("build/host/host.mjs");
    const run = (...args: string[]) =>
      exec(
        process.execPath,
        [cli, ...args, "--data-dir", directory, "--port", String(port)],
        { timeout: process.platform === "win32" ? 25_000 : 10_000 },
      );
    try {
      // A stale legacy PID now belongs to this unrelated test process.
      writeFileSync(join(directory, "owner.lock"), String(process.pid));
      expect((await run("start", "--umask", "0027")).stdout).toContain("Host started");
      expect((await run("status")).stdout).toContain("Host is running");
      expect((await run("task", "list")).stdout).toContain("No scheduled tasks");
      await expect(run("task", "run", "Drive")).rejects.toThrow('There is no task "Drive" on this machine');
      await expect(run("task", "run")).rejects.toThrow("Name a task");
      await expect(run("task", "run", "Drive", "and", "delete", "it")).rejects.toThrow("Name a task");
      await expect(run("serve")).rejects.toThrow("A host already owns");
      const before = JSON.parse((await run("connection-info")).stdout);
      // Connecting to an existing host must not install a service or restart it.
      expect(JSON.parse((await run("service", "install")).stdout)).toEqual(
        before,
      );
      const device = JSON.parse(
        (await run("pair", "--name", "Test laptop")).stdout,
      ) as { id: string; token: string; environmentId: string };
      const describe = () =>
        fetch(`http://127.0.0.1:${port}/rpc`, {
          method: "POST",
          headers: { Authorization: `Bearer ${device.token}` },
          body: JSON.stringify({
            version: 1,
            method: "environment.describe",
            params: {},
          }),
        });
      const response = await describe();
      expect(response.status).toBe(200);
      expect(
        ((await response.json()) as { result: { environmentId: string } })
          .result.environmentId,
      ).toBe(device.environmentId);
      const rpc = async (method: string, params: unknown) => {
        const answer = await fetch(`http://127.0.0.1:${port}/rpc`, {
          method: "POST",
          headers: { Authorization: `Bearer ${device.token}` },
          body: JSON.stringify({ version: 1, environmentId: device.environmentId, method, params }),
        });
        return ((await answer.json()) as { result: never }).result;
      };
      const project = (await rpc("projects.open", { cwd: directory })) as { id: string };
      const { sessionId } = (await rpc("commands.dispatch", { type: "create", commandId: "create", projectId: project.id, harness: "opencode", model: "opencode:none", runtimeMode: "supervised" })) as { sessionId: string };
      const say = (words: string[], text: string) => send(cli, directory, port, words, text);
      // Long, and not in one piece: a letter of several bytes may be cut between two.
      const words = `Lane 2 is done. ${"é€😀".repeat(20_000)}`;
      expect(await say([sessionId], `${words}\n`)).toMatchObject({ code: 0, out: expect.stringMatching(/^(Sent|Waits in line)\n$/) });
      const { session } = (await rpc("sessions.get", { sessionId })) as { session: { blocks: { role: string; text: string; automatic?: boolean }[] } };
      expect(session.blocks[0]).toMatchObject({ role: "user", automatic: true });
      expect(session.blocks[0].text === words).toBe(true);
      expect(await say(["Nobody"], "Hi")).toMatchObject({ code: 1, error: expect.stringContaining('no chat "Nobody"') });
      expect(await say([sessionId], "\n")).toMatchObject({ code: 1, error: expect.stringContaining("empty") });
      expect(await say([sessionId], "x".repeat(256_001))).toMatchObject({ code: 1, error: expect.stringContaining("too long") });
      expect(await say([], "Hi")).toMatchObject({ code: 1, error: expect.stringContaining("Name a chat") });
      expect(await say([sessionId, "yes"], "Hi")).toMatchObject({ code: 1, error: expect.stringContaining("Name a chat") });
      // A paired device is not the machine's own user.
      const asDevice = await fetch(`http://127.0.0.1:${port}/lifecycle`, {
        method: "POST",
        headers: { Authorization: `Bearer ${device.token}` },
        body: JSON.stringify({ action: "send", chat: sessionId, text: "Hi" }),
      });
      expect(asDevice.status).toBe(403);
      if (process.platform !== "win32") {
        expect(statSync(directory).mode & 0o777).toBe(0o700);
        expect(statSync(join(directory, "running.json")).mode & 0o777).toBe(
          0o600,
        );
        expect(statSync(join(directory, "host.db")).mode & 0o777).toBe(0o600);
        // What is made for the person has the person's own file mask.
        const parent = mkdtempSync(join(tmpdir(), "fibril-cli-projects-"));
        try {
          const made = await fetch(`http://127.0.0.1:${port}/rpc`, {
            method: "POST",
            headers: { Authorization: `Bearer ${device.token}` },
            body: JSON.stringify({ version: 1, environmentId: device.environmentId, method: "projects.create", params: { parent, name: "Kit" } }),
          });
          const { result } = (await made.json()) as { result: { cwd: string } };
          expect(statSync(result.cwd).mode & 0o777).toBe(0o750);
        } finally {
          rmSync(parent, { recursive: true, force: true });
        }
      }
      await run("revoke", device.id);
      await expect(run("revoke", device.id)).rejects.toThrow(
        "Device not found",
      );
      expect((await describe()).status).toBe(401);
      expect((await run("stop")).stdout).toContain("Host is stopping");
      await vi.waitFor(() =>
        expect(existsSync(join(directory, "running.json"))).toBe(false),
      );
      expect((await run("status")).stdout).toContain("Host is stopped");
    } finally {
      if (existsSync(join(directory, "running.json"))) {
        const state = JSON.parse(
          readFileSync(join(directory, "running.json"), "utf8"),
        ) as { pid: number };
        try {
          await run("stop");
        } catch {
          try {
            process.kill(state.pid, "SIGTERM");
          } catch {
            /* gone */
          }
        }
        await vi.waitFor(() =>
          expect(existsSync(join(directory, "running.json"))).toBe(false),
        );
      }
      rmSync(directory, { recursive: true, force: true });
    }
  },
  process.platform === "win32" ? 60_000 : 20_000,
);
