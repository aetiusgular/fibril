import { useMemo, useState, type ReactNode } from "react";
import { formatFileSize } from "../../files/model/filePreview";
import { ActivitySection } from "../../activity/ui/ActivitySection";
import { AllowedApps, LiveApp, useLiveApp } from "../../computer-use/ui/LiveApp";
import { PreviewServerSection } from "../../app-preview/ui/PreviewServerSection";
import { SessionPrivacySection } from "../../privacy-view/ui/SessionPrivacy";
import { sessionFacts } from "../../session-panel/model/sessionFacts";
import { latestTaskListBlock } from "../../session-panel/model/sessionProgress";
import { summarizeToolUse } from "../../session-panel/model/sessionToolUse";
import { RunningSection } from "../../session-panel/ui/RunningSection";
import { ContextSection } from "../../session-preamble/ui/ContextSection";
import { contextPercent, contextTooltip } from "../../sessions/model/contextUsage";
import { findModel } from "../../sessions/model/models";
import { HARNESS_TITLE, sessionWorkCwd, type Session } from "../../sessions/model/session";
import { PreviewSection } from "../../tool-images";
import { isYours, modelPlace, PLACE_LABEL } from "../model/modelPlace";
import { sessionOutputList, sessionWorkers, type Output } from "../model/sessionTab";
import { ShellIcon, type ShellIconName } from "./ShellIcon";

const MAX_ROWS = 8;

/** What this chat is doing, made and used, read from the chat itself. */
export function SessionTab({ session, visible, onOpenFile, onOpenDiff, onOpenArtifact, onShowInChat, onNewChatLike, onCompact }: {
  session: Session | null;
  visible: boolean;
  onOpenFile: (path: string) => void;
  onOpenDiff: (path: string) => void;
  onOpenArtifact: (id: string) => void;
  onShowInChat: (blockId: string) => void;
  onNewChatLike?: () => void;
  onCompact?: () => void;
}) {
  if (!session) return <Empty>Open a chat to see what it is doing.</Empty>;
  return <Body key={session.id} session={session} visible={visible} onOpenFile={onOpenFile} onOpenDiff={onOpenDiff} onOpenArtifact={onOpenArtifact} onShowInChat={onShowInChat} onNewChatLike={onNewChatLike} onCompact={onCompact} />;
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-4 py-5 text-[13px] leading-5 text-cs-faint">{children}</p>;
}

export function PanelBlock({ title, side, children }: { title: string; side?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} data-session-block={title} className="flex min-w-0 flex-col pb-4">
      <h3 className="flex h-7 items-center gap-2 text-[12.5px] text-cs-faint"><span className="flex-1">{title}</span>{side ? <span className="text-xs">{side}</span> : null}</h3>
      {children}
    </section>
  );
}

function Row({ icon, label, side, title, onClick }: { icon: ReactNode; label: string; side?: ReactNode; title?: string; onClick?: () => void }) {
  return (
    <button type="button" title={title ?? label} disabled={!onClick} onClick={onClick} className="-mx-2 flex h-7 min-w-0 cursor-default items-center gap-3 rounded-md px-2 text-left text-sm outline-none enabled:hover:bg-cs-raised focus-visible:ring-1 focus-visible:ring-cs-local">
      <span className="grid w-4 shrink-0 place-items-center text-cs-muted">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {side ? <span className="shrink-0 text-xs tabular-nums text-cs-faint">{side}</span> : null}
    </button>
  );
}

const OUTPUT_ICON: Record<Output["kind"], ShellIconName> = { artifact: "artifact", file: "file", image: "image" };

function Body({ session, visible, onOpenFile, onOpenDiff, onOpenArtifact, onShowInChat, onNewChatLike, onCompact }: {
  session: Session; visible: boolean; onOpenFile: (path: string) => void; onOpenDiff: (path: string) => void; onOpenArtifact: (id: string) => void; onShowInChat: (blockId: string) => void; onNewChatLike?: () => void; onCompact?: () => void;
}) {
  const cwd = sessionWorkCwd(session);
  const live = useLiveApp(session.id, !!session.busy, visible);
  const tasks = useMemo(() => latestTaskListBlock(session.blocks), [session.blocks]);
  const outputs = useMemo(() => sessionOutputList(session.blocks, cwd), [session.blocks, cwd]);
  const workers = useMemo(() => sessionWorkers(session.blocks), [session.blocks]);
  const use = useMemo(() => summarizeToolUse(session.blocks, { harness: session.harness, cwd }), [session.blocks, session.harness, cwd]);
  const [allOutputs, setAllOutputs] = useState(false);
  const [more, setMore] = useState(false);
  const facts = useMemo(() => sessionFacts(session), [session]);
  const shown = allOutputs ? outputs : outputs.slice(-MAX_ROWS);
  const percent = contextPercent(session.context);
  const skills = use.items.otherTools.filter((item) => /^skill\b/i.test(item.label));
  const started = session.blocks.length > 0;
  return (
    <div data-session-tab className="cs-scroll cs-session-tab min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-3">
      {live ? <LiveApp chatId={session.id} frame={live} /> : null}
      {workers.length > 1 ? (
        <PanelBlock title="Who worked on this chat">
          {workers.map((worker) => {
            const place = modelPlace(findModel(worker.modelId) ?? { harness: worker.harness });
            return (
              <div key={`${worker.harness}:${worker.modelId}`} data-worker={worker.harness} className="flex gap-3 py-1.5 text-sm leading-[18px]">
                <ShellIcon name={isYours(place) ? "chip" : "cloud"} size={16} className={isYours(place) ? "text-cs-local" : "text-cs-muted"} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{HARNESS_TITLE[worker.harness]}</p>
                  <p className="truncate text-[13px] text-cs-muted">{worker.model}</p>
                  <p className="text-[13px] text-cs-muted">{PLACE_LABEL[place]}</p>
                </div>
                <span className="text-xs text-cs-faint">{worker.turns} {worker.turns === 1 ? "turn" : "turns"}</span>
              </div>
            );
          })}
        </PanelBlock>
      ) : null}
      {live ? null : <PreviewSection blocks={session.blocks} cwd={cwd} />}
      <AllowedApps chatId={session.id} />
      <PanelBlock title="Progress">
        {tasks ? (
          <ol className="flex flex-col">
            {tasks.list.items.map((item, index) => (
              <li key={item.id ?? index} data-step={item.status} className={`flex gap-3 py-[3px] text-sm leading-5 ${item.status === "completed" ? "text-cs-muted" : ""}`}>
                <span className="grid h-5 w-4 shrink-0 place-items-center">
                  {item.status === "completed" ? <ShellIcon name="check" size={13} className="text-cs-ok" /> : <span className={`size-[7px] rounded-full border-[1.6px] ${item.status === "in_progress" ? (session.busy ? "cs-working-dot border-cs-wait" : "border-cs-wait") : "border-cs-faint"}`} />}
                </span>
                <span className="min-w-0 break-words">{item.text}</span>
              </li>
            ))}
          </ol>
        ) : <p className="text-[13px] leading-5 text-cs-faint">{started ? "The agent has not made a task list." : "The agent's task list shows up here."}</p>}
      </PanelBlock>
      {outputs.length > 0 ? (
        <PanelBlock title="Outputs">
          {shown.map((output) => (
            <Row
              key={output.key} icon={<ShellIcon name={OUTPUT_ICON[output.kind]} size={15} />} label={output.name} title={output.target}
              side={output.kind === "artifact" ? "artifact" : output.kind === "image" ? (output.size ? formatFileSize(output.size) : "") : <>{output.added ? `+${output.added}` : ""}{output.added && output.removed ? " " : ""}{output.removed ? `-${output.removed}` : ""}</>}
              onClick={() => (output.kind === "artifact" ? onOpenArtifact(output.target) : output.kind === "file" ? onOpenDiff(output.target) : onOpenFile(output.target))}
            />
          ))}
          {outputs.length > shown.length ? <button type="button" onClick={() => setAllOutputs(true)} className="h-7 cursor-default text-left text-xs text-cs-faint outline-none hover:text-cs-text focus-visible:underline">{outputs.length - shown.length} more</button> : null}
        </PanelBlock>
      ) : null}
      <RunningSection sessionId={session.id} harness={session.harness} blocks={session.blocks} pushed={session.backgroundItems} busy={session.busy} active={visible} onShowInChat={onShowInChat} />
      {use.mcpServers.length + skills.length > 0 ? (
        <PanelBlock title="Used in this chat">
          {skills.map((item) => <Row key={item.label} icon={<ShellIcon name="spark" size={15} />} label={item.label} side={item.calls} onClick={() => onShowInChat(item.blockId)} />)}
          {use.mcpServers.map((server) => <Row key={server.server} icon={<ShellIcon name="plug" size={15} />} label={server.server} title={server.tools.map((tool) => `${tool.name}, ${tool.calls}`).join("\n") || server.server} side={server.calls} onClick={() => onShowInChat(server.blockId)} />)}
        </PanelBlock>
      ) : null}
      {percent !== null ? (
        <PanelBlock title="Context">
          <div role="meter" aria-label="Context used" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} title={contextTooltip(session.context!).detail} className="mb-1.5 mt-1.5 h-1 overflow-hidden rounded-sm bg-cs-line">
            <div className={`h-full ${percent >= 90 ? "bg-cs-bad" : percent >= 75 ? "bg-cs-wait" : "bg-cs-local"}`} style={{ width: `${Math.max(percent, 1)}%` }} />
          </div>
          <p className="flex items-center text-[13px] leading-5 text-cs-muted">
            <span className="flex-1">{percent}% of the window used</span>
            {onCompact ? <button type="button" disabled={session.busy} onClick={onCompact} className="cursor-default text-xs text-cs-faint outline-none enabled:hover:text-cs-text focus-visible:underline disabled:opacity-50">Compact</button> : null}
          </p>
        </PanelBlock>
      ) : null}
      <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="mb-2 flex h-7 cursor-default items-center gap-1.5 text-[12.5px] text-cs-faint outline-none hover:text-cs-text focus-visible:underline">
        More about this chat <ShellIcon name="right" size={11} className={`transition-transform ${more ? "rotate-90" : ""}`} />
      </button>
      {more ? (
        <div data-session-more className="pb-6">
          <ContextSection sessionId={session.id} project={session.cwd} session={session} onNewChat={onNewChatLike} />
          <PreviewServerSection sessionId={session.id} project={session.cwd} workCwd={cwd} />
          <SessionPrivacySection session={session} />
          <ActivitySection sessionId={session.id} />
          <PanelBlock title="Set up as">
            <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-y-1.5 text-[13px] leading-5">
              {facts.map((fact) => <div key={fact.label} className="contents"><dt className="text-cs-faint">{fact.label}</dt><dd title={fact.title} className="truncate">{fact.value}</dd></div>)}
            </dl>
          </PanelBlock>
        </div>
      ) : null}
    </div>
  );
}
