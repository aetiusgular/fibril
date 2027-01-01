import { createRoot } from "react-dom/client";
import { paintChatTheme } from "../../src/features/chat-shell/model/chatLayout";
import "../../src/styles/index.css";
import "../../src/features/chat-shell/ui/chatShell.css";

/** A project's Scheduled tab and the form behind it. The computer and its machine are played. */
type Args = Record<string, unknown>;
const calls: [string, Args | undefined][] = [];
const oslo = { id: "m1", environmentId: "oslo", name: "oslo", endpoint: "ada@oslo", platform: "linux" };
const tasks: Args[] = [];
const folder = { id: "p1", cwd: "/home/ada/shop", name: "shop", repo: true };
const onOslo = (method: string, params: Args) => {
  calls.push([method, params]);
  if (method === "environment.describe") return { capabilities: ["tasks", "tasks.chat", "tasks.times", "tasks.check", "tasks.agent"] };
  if (method === "models.list") return { models: { pi: [{ id: "pi:big", harness: "pi", name: "Big", nativeId: "big" }] }, defaultModel: "pi:big" };
  if (method === "projects.open") return folder;
  if (method === "tasks.list") return { tasks, runs: [] };
  if (method === "tasks.save") {
    const made = { ...params, id: "t1", cwd: folder.cwd, nextRunAt: Date.now() + 3_600_000, createdAt: 1, updatedAt: 1 };
    tasks.push(made);
    return made;
  }
  return {};
};
Object.assign(window, {
  played: calls,
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => 1,
    invoke: async (command: string, args?: Args) => {
      calls.push([command, args]);
      if (command === "chat_home") return `/app/chats/${args!.name}`;
      if (command === "automation_list") return [];
      if (command === "remote_machines") return [oslo];
      if (command === "remote_request") return onOslo(args!.method as string, args!.params as Args);
      return null;
    },
  },
});
paintChatTheme("dark");
const { ProjectSchedule } = await import("../../src/features/chat-shell/ui/ProjectSchedule");
const { rememberRemoteProjects } = await import("../../src/features/connections/model/remoteProjects");
rememberRemoteProjects("oslo", [folder] as never);
const shop = { path: "/Users/ada/shop", key: "/Users/ada/shop", name: "shop", color: "#d9604c", repo: true };
const nothing = () => undefined;
createRoot(document.getElementById("root")!).render(
  <div className="cs-canvas min-h-screen px-8 text-cs-text"><div className="mx-auto max-w-[860px]">
    <ProjectSchedule path={new URLSearchParams(location.search).has("all") ? undefined : shop.path} projects={[shop]} projectOf={(cwd) => (cwd === shop.path ? shop : null)} sayOf={() => ""} needsYou={() => false} onLaunch={nothing} onOpenChat={nothing} onEdit={nothing} />
  </div></div>,
);
