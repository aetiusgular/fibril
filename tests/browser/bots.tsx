import { useState } from "react";
import { createRoot } from "react-dom/client";
import { paintChatTheme } from "../../src/features/chat-shell/model/chatLayout";
import type { Bot } from "../../src/features/bots/model/bots";
import "../../src/styles/index.css";
import "../../src/features/chat-shell/ui/chatShell.css";

/** The real sidebar and the real window for a new bot. The computer behind them is played. */
type Args = Record<string, unknown>;
const calls: [string, Args | undefined][] = [];
const fail = new URLSearchParams(location.search).get("fail");
const tooOld = new URLSearchParams(location.search).has("old");
const oslo = { id: "m1", environmentId: "oslo", name: "oslo", endpoint: "ada@oslo", platform: "linux" };
const onOslo = (method: string, params: Args) => {
  if (method === "environment.describe") return { capabilities: tooOld ? ["tasks"] : ["tasks", "tasks.chat"] };
  if (method === "models.list") return { models: { pi: [{ id: "pi:big", harness: "pi", name: "Big", nativeId: "big" }] }, defaultModel: "pi:big" };
  if (method === "projects.create") return { id: "p1", name: params.name, cwd: `/srv/ada/Fibril/Bots/${params.name}` };
  if (method === "tasks.list") return { tasks: [], runs: [] };
  return {};
};
Object.assign(window, {
  bots: { calls, said: [] as unknown[] },
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => 1,
    invoke: async (command: string, args?: Args) => {
      calls.push([command, args]);
      if (command === fail) throw "The disk is full";
      if (command === "home_dir" || command === "plugin:path|resolve_directory") return "/home/ada";
      if (command === "project_folder_create") return `${args!.parent}/${args!.name}`;
      if (command === "project_context_save") return "hash";
      if (command === "automation_list") return [];
      if (command === "remote_machines") return new URLSearchParams(location.search).has("machine") ? [oslo] : [];
      if (command === "remote_request") return onOslo(args!.method as string, args!.params as Args);
      return null;
    },
  },
});
paintChatTheme("dark");

const { ChatSidebar } = await import("../../src/features/chat-shell/ui/ChatSidebar");
const { BotDialog } = await import("../../src/features/bots/ui/BotDialog");
const { changeBot } = await import("../../src/features/bots/model/bots");
const { projectKey } = await import("../../src/shared/lib/paths");
const say = (value: unknown) => (window as unknown as { bots: { said: unknown[] } }).bots.said.push(value);
const nothing = () => undefined;
const chat = (id: string, title: string, cwd: string) => ({ id, title, cwd, harness: "pi", model: "m", updatedAt: Date.now() - 60_000, createdAt: 1 });

function App() {
  const [dialog, setDialog] = useState<{ bot?: Bot } | null>(null);
  const [states, setStates] = useState<Record<string, string>>({});
  Object.assign(window, { setStates });
  const work = { path: "/home/ada/shop", key: projectKey("/home/ada/shop"), name: "shop", color: "#d9604c", repo: true };
  return (
    <div className="flex h-[640px]">
      <ChatSidebar
        page="chat" activeChatId="c9" needsCount={0} trafficLights={false} canGoBack={false} canGoForward={false} usage={null}
        chats={[chat("c1", "Morning brief", "/home/ada/Fibril/Bots/scout"), chat("c2", "Spare run", "/home/ada/Fibril/Bots/scout"), chat("c3", "Fix the cart", "/home/ada/shop")] as never}
        stateOf={(id) => (states[id] ?? "idle") as never}
        projectOf={(cwd) => (cwd === work.path ? work : { ...work, path: cwd, key: projectKey(cwd), name: "Scout" })} projects={[work]}
        bots={{
          onNew: () => setDialog({}), onOpen: (bot, id) => say(["open", bot.name, id]), onPage: (bot) => say(["page", bot.name]),
          onEdit: (bot) => setDialog({ bot }), onStartOver: (bot) => say(["over", bot.name]), onRemove: (bot) => say(["remove", bot.name]),
        }}
        onGoBack={nothing} onGoForward={nothing} onToggle={nothing} onNewChat={nothing} onSearch={nothing} onAgents={nothing} onArtifacts={nothing} onScheduled={nothing}
        onOpenProject={nothing} onNewChatIn={nothing} onAddProject={nothing} onRemoveProject={nothing} onOpenChat={nothing} onRenameChat={nothing} onPinChat={nothing}
        onArchiveChat={nothing} onSaveChat={nothing} onRemindChat={nothing} onArchived={nothing} onDeleteChat={nothing} onSettings={nothing}
      />
      {dialog ? <BotDialog bot={dialog.bot} onAddMachine={() => say(["add machine"])} onClose={() => setDialog(null)} onDone={(bot) => { setDialog(null); if (!dialog.bot) changeBot(bot.id, { chatId: "c1" }); say(["done", bot.name]); }} /> : null}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
