import { useState } from "react";
import { createRoot } from "react-dom/client";
import { paintChatTheme } from "../../src/features/chat-shell/model/chatLayout";
import type { ChatState } from "../../src/features/chat-shell/model/chatGroups";
import { selectDeckTab, type Deck } from "../../src/features/chat-shell/model/deck";
import { DeckView } from "../../src/features/chat-shell/ui/DeckView";
import type { StripTab } from "../../src/features/chat-shell/ui/PaneStrip";
import "../../src/styles/index.css";
import "../../src/features/chat-shell/ui/chatShell.css";

paintChatTheme("dark");

// `?tabs=aab&active=1&states=idle,done,idle&folded=a`: two chats of project a, then one of project b.
const query = new URLSearchParams(location.search);
const states = (query.get("states") ?? "").split(",") as ChatState[];
const tabs: StripTab[] = [...(query.get("tabs") ?? "aab")].map((project, index) => ({
  id: `t${index}`, title: `Chat ${index}`, state: states[index] || "idle", projectKey: project, projectPath: `/${project}`, closable: true,
}));
const colors: Record<string, string> = { a: "#5b7fe0", b: "#d9604c", c: "#d9a441" };

function App() {
  const [deck, setDeck] = useState<Deck>({
    root: { kind: "pane", id: "p", tabIds: tabs.map((tab) => tab.id), activeId: `t${query.get("active") ?? 0}` }, focusedId: "p",
  } as Deck);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set(query.get("folded") ?? ""));
  const select = (id: string) => setDeck((now) => selectDeckTab(now, id));
  return (
    <>
      <div style={{ position: "relative", width: 900, height: 300 }}>
        <DeckView
          deck={deck} tabs={tabs} collapsed={collapsed} lastSeen={(id) => Number(id.slice(1))}
          projectOf={(path) => ({ path, key: path.slice(1), name: path.slice(1), color: colors[path.slice(1)], repo: true })}
          renderTab={(id) => <p>On screen: {id}</p>}
          onDeck={setDeck} onSelect={select}
          onFold={(key, folded) => setCollapsed((now) => new Set(folded ? [...now, key] : [...now].filter((one) => one !== key)))}
          onClose={() => undefined} onCloseMany={() => undefined} onKeep={() => undefined} onPlus={() => undefined} onSplitTerminal={() => undefined}
        />
      </div>
      {tabs.map((tab) => <button key={tab.id} type="button" onClick={() => select(tab.id)}>Sidebar {tab.id}</button>)}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
