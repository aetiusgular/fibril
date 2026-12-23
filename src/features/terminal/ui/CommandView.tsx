import { useLayoutEffect, useRef } from "react";
import { ColoredText } from "../../chat-shell/ui/ColoredText";
import { toolCallDetail } from "../../sessions/model/toolCallDetail";
import { toolCallState } from "../../sessions/model/transcriptActivity";
import { sessionWorkCwd, type Block, type Session } from "../../sessions/model/session";
import { ToolDetailSession, useToolDetail } from "../../sessions/ui/useToolDetail";

export type CommandSource = { sessionId: string; blockId: string };
export function commandBlock(sessions: readonly Session[], { sessionId, blockId }: CommandSource) {
  const session = sessions.find((entry) => entry.id === sessionId);
  return { session, block: session?.blocks.find((entry) => entry.id === blockId) };
}

/** A command an agent runs, shown as it runs. You read it here; the agent has the keyboard. */
export function CommandView({ source, sessions, visible }: { source: CommandSource; sessions: readonly Session[]; visible: boolean }) {
  const { session, block } = commandBlock(sessions, source);
  if (!session || !block) return <p className="p-4 font-sans text-[13px] text-cs-muted">The chat that ran this is closed. Its output is in the chat.</p>;
  return <ToolDetailSession.Provider value={source.sessionId}><Output session={session} block={block} visible={visible} /></ToolDetailSession.Provider>;
}

function Output({ session, block, visible }: { session: Session; block: Block; visible: boolean }) {
  const output = useToolDetail(block, visible);
  const state = toolCallState(block);
  const running = session.busy && state === "pending";
  const whole = output.omitted && block.tool ? { ...block, tool: { ...block.tool, detail: output.detail ?? "Loading output…" } } : block;
  const text = (state === "rejected" ? whole.tool?.detail : toolCallDetail(whole, session.cwd, running)?.response) ?? "";
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => { if (visible && stick.current && box.current) box.current.scrollTop = box.current.scrollHeight; }, [text, visible, running, state]);
  const folder = sessionWorkCwd(session).split("/").slice(-2).join("/");
  return (
    <div ref={box} data-command-view={running ? "running" : state} tabIndex={0} onScroll={(event) => { const at = event.currentTarget; stick.current = at.scrollHeight - at.scrollTop - at.clientHeight < 24; }} className="cs-scroll cs-selectable h-full overflow-auto px-4 py-3 font-mono text-[13px] leading-[22px] text-cs-muted outline-none">
      <pre className="whitespace-pre-wrap break-words font-mono">
        <span className="text-cs-text">{folder} $ {block.tool?.command ?? block.text}</span>{"\n"}
        <ColoredText text={text.replace(/\s+$/, "")} />
        {running ? <span aria-label="Running" className="cs-working-dot ml-0.5 inline-block h-[17px] w-2 translate-y-[3px] bg-cs-text" /> : <span className="text-cs-faint">{text.trim() ? "\n" : ""}{state === "rejected" ? "It failed." : state === "pending" ? "It was stopped." : "It ended."}</span>}
      </pre>
    </div>
  );
}
