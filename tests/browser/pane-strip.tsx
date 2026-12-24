import { createRoot } from "react-dom/client";
import { PaneStrip, type StripTab } from "../../src/features/chat-shell/ui/PaneStrip";
import "../../src/styles/index.css";

// `?tabs=aab&active=2&dirty=0&agent=1:working`: two tabs of project a, then one of project b. The first has unsaved text, an agent uses the second.
const query = new URLSearchParams(location.search);
const tabs: StripTab[] = [...(query.get("tabs") ?? "aab")].map((project, index) => ({
  id: `t${index}`, title: `A chat with quite a long name, number ${index}`, state: "seen", projectKey: project, projectPath: `/${project}`, closable: true,
  dirty: query.get("dirty") === String(index),
  ...(query.get("agent")?.startsWith(`${index}:`) ? { icon: "globe" as const, agent: query.get("agent")!.slice(2) as "working" | "yours" } : {}),
}));
createRoot(document.getElementById("root")!).render(
  <div style={{ width: Number(query.get("width") ?? 300) }}>
    <PaneStrip
      pane={{ id: "p", tabIds: tabs.map((tab) => tab.id), activeId: `t${query.get("active") ?? tabs.length - 1}` } as never}
      tabs={tabs} focused collapsed={new Set()} lastSeen={() => 0} menuOpen={false}
      projectOf={(path) => ({ path, key: path.slice(1), name: path.slice(1), color: "#e06", repo: true })}
      onSelect={() => undefined} onClose={() => undefined} onKeep={() => undefined} onFold={() => undefined} onMenu={() => undefined} onPlus={() => undefined} onDragStart={() => undefined}
    />
  </div>,
);
