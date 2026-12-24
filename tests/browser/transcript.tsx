import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AgentTranscript } from "../../src/features/sessions/ui/AgentTranscript";
import { ShellContext, type ShellContextValue } from "../../src/features/chat-shell/ui/ShellContext";
import type { Block } from "../../src/features/sessions/model/session";
import {
  saveTranscriptAnchor,
  saveTranscriptLayout,
} from "../../src/features/settings/model/appearance";
import "../../src/styles/index.css";

saveTranscriptAnchor(false);
saveTranscriptLayout("chat");

// Settled plain text isolates layout during scrolling from streaming, image
// loading and asynchronous syntax highlighting. Turns deliberately vary in size.
const blocks: Block[] = Array.from({ length: 20 }, (_, index): Block[] => [
  {
    id: `user-${index}`,
    role: "user",
    text: `Prompt ${index}: explain this behavior and preserve my place while reading.`,
  },
  {
    id: `reply-${index}`,
    role: "assistant",
    text: Array.from(
      { length: 8 + (index % 5) * 8 },
      (_, paragraph) =>
        `Paragraph ${paragraph}. This is a settled answer with enough text to exercise variable message heights.`,
    ).join("\n\n"),
  },
]).flat();

// Like the transcript pool, parking detaches the transcript from the page.
const root = document.getElementById("root")!;
const host = document.createElement("div");
host.className = "contents";
root.appendChild(host);

function Fixture() {
  const [parked, setParked] = useState(false);
  useEffect(() => {
    Object.assign(window, {
      parkTranscript: () => {
        host.remove();
        setParked(true);
      },
      showTranscript: () => {
        root.appendChild(host);
        setParked(false);
      },
    });
  }, []);
  return (
    <AgentTranscript
      blocks={blocks}
      initialTurns={20}
      visible={!parked}
      parked={parked}
    />
  );
}

/** The window draws steps and questions as cards when it finds this. */
const shell = {
  projects: [], chats: [], projectOf: () => null, stateOf: () => "idle",
  showCommand: () => {}, stop: () => {},
} as unknown as ShellContextValue;

/** A turn that asks before a command, with `waiting` more commands behind it. */
function AskFixture({ waiting }: { waiting: number }) {
  const [answered, setAnswered] = useState(false);
  const [behind, setBehind] = useState(waiting);
  useEffect(() => {
    Object.assign(window, { callMore: () => setBehind((count) => count + 1) });
  }, []);
  const command = (id: string, text: string, asks: boolean): Block => ({
    id,
    role: "tool",
    text,
    tool: { callId: id, title: text, kind: "execute", command: text, status: answered ? "completed" : "pending" },
    ...(asks ? { approval: answered ? { requestId: 1, decided: "allow" as const } : { requestId: 1 } } : {}),
  });
  return (
    <ShellContext.Provider value={shell}>
    <AgentTranscript
      blocks={[
        ...blocks.slice(-4),
        { id: "ask-prompt", role: "user", text: "Run them all" },
        command("ask", "echo one", true),
        ...Array.from({ length: behind }, (_, at) => command(`held-${at}`, `echo ${at + 2}`, false)),
      ]}
      busy
      visible
      initialTurns={20}
      onApproval={() => setAnswered(true)}
    />
    </ShellContext.Provider>
  );
}

const params = new URLSearchParams(location.search);
if (params.has("height")) root.style.height = `${params.get("height")}px`;
createRoot(host).render(
  params.has("ask") ? <AskFixture waiting={Number(params.get("ask"))} /> : <Fixture />,
);
