import { memo, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ApprovalDecision } from "../../../integrations/harness";
import { unwrapShellCommand } from "../../../integrations/harness/core/shellIntent";
import { Shimmer } from "../../../shared/ui/Shimmer";
import { HARNESS_TITLE, type Block, type HarnessId, type ToolPreview } from "../../sessions/model/session";
import { toolCallDetail } from "../../sessions/model/toolCallDetail";
import { isFailedStatus, isStatusStep, isToolBlock, toolCallLabel, toolCallState, workKind } from "../../sessions/model/transcriptActivity";
import { ToolDetailSession, useToolDetail } from "../../sessions/ui/useToolDetail";
import { TranscriptVisibility } from "../../sessions/ui/transcriptVisibility";
import { ASK_CARD_CLASS } from "../../sessions/model/transcriptEnd";
import { AllowForChatButton } from "../../tool-access/ui/AllowForChatButton";
import { ApprovalRuleMenu } from "../../tool-access/ui/ApprovalRuleMenu";
import { alwaysAllowHostOptions, networkApprovalView, type ApprovalOptions } from "../../tool-access/model/networkApproval";
import type { ToolImageRef } from "../../tool-images/model/toolImages";
import { openToolImageGallery } from "../../tool-images/ui/toolImageGalleryStore";
import { useToolImageThumbnail } from "../../tool-images/ui/useToolImage";
import { useRewrite, withPreview } from "../model/rewrite";
import { askFor, endedAs, groupTitle, isScreenTool, onlyRepeats, OPEN_CARDS, shortPath, shortTime, workParts, workTime, type HeldCard } from "../model/work";
import { highlight } from "../../files/ui/FilePreview";
import { useShell } from "./ShellContext";
import { ColoredText } from "./ColoredText";
import { ShellIcon, type ShellIconName } from "./ShellIcon";

type OnApproval = (requestId: number, decision: ApprovalDecision, options?: ApprovalOptions) => void;
type Shared = {
  cwd?: string;
  /** The turn moved past this work, so nothing in it is running. */
  done: boolean;
  harness?: HarnessId;
  onApproval?: OnApproval;
  onOpenFile?: (path: string) => void;
  onOpenDiff?: (path: string) => void;
  /** The app's own row for a step inside an opened group. */
  renderStep: (block: Block, live: boolean) => ReactNode;
  /** The app's own controls, for a sign-in or a site question. */
  renderQuestion: (block: Block) => ReactNode;
  renderText: (block: Block) => ReactNode;
};
type Around = {
  /** The line above already says what all of this is, so one group in it needs no line of its own. */
  told?: boolean;
  /** The chat waits for an answer, about one of these steps or another. */
  asks?: boolean;
  /** It asks about a step that comes before these. */
  asksAbove?: boolean;
};

/** A turn's work in the chat: folded lines for looking around, cards for what changes things. */
export const WorkTrail = memo(function WorkTrail({ blocks, told, asks, asksAbove = false, ...shared }: Shared & Around & { blocks: Block[] }) {
  const parts = useMemo(() => workParts(blocks, shared.done ? Infinity : OPEN_CARDS, asksAbove), [blocks, shared.done, asksAbove]);
  const asking = parts.findIndex((part) => part.type === "ask");
  return (
    <div data-work-trail className="flex min-w-0 flex-col gap-3 px-4 py-1.5 font-sans">
      {parts.map((part, index) => {
        // Pi asks about every step of a message first and only then runs them.
        const held = asksAbove || (shared.harness === "pi" ? !!asks || asking >= 0 : asking >= 0 && index > asking);
        if (part.type === "group") {
          const pending = part.steps.some((step) => toolCallState(step) === "pending");
          const waits = !shared.done && held && pending;
          // A step that has ended is not under way while the chat waits.
          const live = !shared.done && index === parts.length - 1 && !waits && (!asks || pending);
          if (part.steps.every(isStatusStep)) return <StatusLines key={part.id} steps={part.steps} live={live} />;
          return told && parts.length === 1 ? <Steps key={part.id} steps={part.steps} live={live} shared={shared} /> : <WorkGroup key={part.id} steps={part.steps} live={live} waits={waits} shared={shared} />;
        }
        if (part.type === "waiting") return <WaitingSteps key={part.id} cards={part.cards} shared={shared} />;
        if (part.type === "command") return <CommandCard key={part.id} block={part.block} held={held} {...shared} />;
        if (part.type === "edit") return <EditCard key={part.id} block={part.block} held={held} {...shared} />;
        if (part.type === "ask") return <AskCard key={part.id} block={part.block} {...shared} />;
        return <div key={part.id}>{shared.renderText(part.block)}</div>;
      })}
    </div>
  );
});

const KIND_ICON: Record<string, ShellIconName> = { edit: "pencil", research: "search", run: "terminal", agent: "agents", other: "plug", note: "list", think: "spark" };

/** One folded line: what it was, how long, a way in, and the pictures it took. */
export function FoldLine({ steps, title, time, note, live = false, open, onToggle, thumbs = true }: {
  steps: Block[]; title: ReactNode; time?: number | null; note?: string; live?: boolean; open: boolean; onToggle?: () => void; thumbs?: boolean;
}) {
  const images = useMemo(() => (thumbs ? steps.flatMap((step) => step.toolImages ?? []) : []), [steps, thumbs]);
  const screen = steps.some((step) => isToolBlock(step) && isScreenTool(step));
  const text = <span className="min-w-0 truncate">{title}</span>;
  return (
    <div className="group flex min-h-7 min-w-0 items-center gap-3 font-sans">
      <button
        type="button" disabled={!onToggle} aria-expanded={onToggle ? open : undefined} onClick={onToggle}
        className={`flex min-w-0 flex-1 cursor-default items-center gap-2 rounded-md text-left text-sm outline-none focus-visible:ring-1 focus-visible:ring-cs-local ${live ? "text-cs-text" : "text-cs-muted enabled:hover:text-cs-text"}`}
      >
        <ShellIcon name={screen ? "globe" : KIND_ICON[workKind(steps)] ?? "list"} size={14} className={live && screen ? "text-cs-local" : "opacity-80"} />
        {live ? <Shimmer className="min-w-0 truncate text-sm" duration={1.6}>{String(title)}</Shimmer> : text}
        {time != null && time >= 100 ? <span className="shrink-0 text-xs tabular-nums text-cs-faint">{shortTime(time)}</span> : null}
        {note ? <span className="shrink-0 text-xs text-cs-faint">{note}</span> : null}
        {onToggle ? <ShellIcon name="right" size={12} className={`text-cs-faint transition-transform ${open ? "rotate-90" : ""}`} /> : null}
      </button>
      {images.length > 0 ? <Shots images={images} live={live} /> : null}
    </div>
  );
}

/** What the app says about the turn, such as what it waits for. */
export function StatusLines({ steps, live }: { steps: Block[]; live: boolean }) {
  return (
    <div className="flex min-w-0 items-start gap-2 font-sans text-sm leading-5 text-cs-muted">
      <ShellIcon name="list" size={14} className="mt-[3px] shrink-0 opacity-80" />
      <div className="min-w-0 flex-1 break-words">
        {steps.map((step, index) => (
          <p key={step.id}>{live && index === steps.length - 1 ? <Shimmer duration={1.6}>{step.text}</Shimmer> : step.text}</p>
        ))}
      </div>
    </div>
  );
}

/** `waits`: a step before these asks first, so they have not begun. */
function WorkGroup({ steps, live, waits, shared }: { steps: Block[]; live: boolean; waits: boolean; shared: Shared }) {
  const [open, setOpen] = useState(false);
  const running = steps.find((step) => isToolBlock(step) && toolCallState(step) === "pending");
  const since = useElapsed(live ? running?.tool?.startedAt : undefined);
  const time = live && running ? since : workTime(steps);
  return (
    <div className="min-w-0">
      <FoldLine steps={steps} title={groupTitle(steps, live || waits)} time={waits ? null : time} note={waits ? "waiting" : undefined} live={live} open={open} onToggle={() => setOpen(!open)} />
      {open ? <div className="mt-1"><Steps steps={steps} live={live} shared={shared} /></div> : null}
    </div>
  );
}

/** What comes after a question, in one line, so the question stays in reach. */
function WaitingSteps({ cards, shared }: { cards: HeldCard[]; shared: Shared }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-waiting-steps className="flex min-w-0 flex-col gap-3">
      <FoldLine steps={cards.map((card) => card.block)} title={`${cards.length} more steps wait for your answer`} open={open} onToggle={() => setOpen(!open)} thumbs={false} />
      {open ? cards.map((card) => card.type === "edit" ? <EditCard key={card.id} block={card.block} held {...shared} /> : <CommandCard key={card.id} block={card.block} held {...shared} />) : null}
    </div>
  );
}

function Steps({ steps, live, shared }: { steps: Block[]; live: boolean; shared: Shared }) {
  return (
    <div className="ml-[6px] flex min-w-0 flex-col border-l border-cs-line pl-4">
      {steps.map((step) => <div key={step.id}>{shared.renderStep(step, live)}</div>)}
    </div>
  );
}

const MAX_SHOTS = 3;

/** The newest pictures of a step, on its own line. Clicking one opens the gallery there. */
function Shots({ images, live }: { images: readonly ToolImageRef[]; live: boolean }) {
  const shown = images.slice(live ? -1 : -MAX_SHOTS);
  const more = images.length - shown.length;
  return (
    <span data-step-shots className="flex shrink-0 items-center gap-2">
      {more > 0 ? (
        <button type="button" aria-label={`Open ${more} more pictures`} onClick={(event) => openToolImageGallery(images[more - 1].id, event.currentTarget)} className="cursor-default rounded px-1 text-xs tabular-nums text-cs-faint outline-none hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">
          +{more}
        </button>
      ) : null}
      {shown.map((image, index) => <Shot key={image.id} image={image} live={live} label={`Open picture ${more + index + 1} of ${images.length}`} />)}
    </span>
  );
}

function Shot({ image, live, label }: { image: ToolImageRef; live: boolean; label: string }) {
  const { url, failed } = useToolImageThumbnail(image.path, true);
  if (failed) return null;
  return (
    <button
      type="button" aria-label={label} data-tool-image={image.id} onClick={(event) => openToolImageGallery(image.id, event.currentTarget)}
      className={`h-[42px] w-[68px] cursor-zoom-in overflow-hidden rounded-[5px] border bg-cs-raised outline-none hover:border-cs-faint focus-visible:ring-1 focus-visible:ring-cs-local ${live ? "border-cs-local" : "border-cs-line"}`}
    >
      {url ? <img src={url} alt="" draggable={false} decoding="async" className="size-full object-cover object-top" /> : null}
    </button>
  );
}

const CARD = "min-w-0 overflow-hidden rounded-[10px] border border-cs-line";

function CardHead({ icon, children, side, open, onToggle, label }: { icon: ShellIconName; children: ReactNode; side?: ReactNode; open?: boolean; onToggle?: () => void; label: string }) {
  return (
    <div className={`relative flex min-h-9 min-w-0 items-center gap-2.5 bg-cs-raised px-3 ${open ? "" : ""}`}>
      {onToggle ? <button type="button" aria-label={label} aria-expanded={open} onClick={onToggle} className="absolute inset-0 cursor-default outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-cs-local" /> : null}
      <ShellIcon name={icon} size={14} className="text-cs-muted" />
      <span className="min-w-0 flex-1 truncate font-mono text-xs leading-5">{children}</span>
      <span className="relative flex shrink-0 items-center gap-2 text-xs tabular-nums text-cs-muted">{side}</span>
    </div>
  );
}

/** Lines of a running command's output kept on screen. */
const LIVE_LINES = 8;

/** `held`: a step still waits for your answer, so this one has not begun. */
type Card = Shared & { block: Block; held: boolean };

function CommandCard({ block, cwd, done, held }: Card) {
  const shell = useShell();
  const sessionId = useContext(ToolDetailSession);
  const state = toolCallState(block);
  const failed = state === "rejected";
  const [override, setOverride] = useState<boolean | null>(null);
  // One that never ran has no output; opening it shows the whole command.
  const repeats = failed && onlyRepeats(block);
  const open = override ?? ((!done || failed) && !repeats);
  const output = useToolDetail(block, open);
  const running = !done && state === "pending";
  const elapsed = useElapsed(running && !held ? block.tool?.startedAt : undefined);
  const whole = output.omitted && block.tool ? { ...block, tool: { ...block.tool, detail: output.detail ?? "Loading output…" } } : block;
  const command = block.tool?.command ? unwrapShellCommand(block.tool.command) : toolCallLabel(block, cwd);
  const text = repeats ? command : failed ? whole.tool?.detail?.trim() : toolCallDetail(whole, cwd, !done)?.response;
  const lines = text?.split("\n") ?? [];
  const shown = override === null && lines.length > LIVE_LINES ? lines.slice(-LIVE_LINES) : lines;
  const time = block.tool?.durationMs;
  return (
    <section aria-label={`Command: ${command}`} data-command-card={running ? (held ? "waiting" : "running") : state} className={CARD}>
      <CardHead
        icon="terminal" label={`${open ? "Hide" : "Show"} the ${repeats ? "whole command" : "output"}`} open={open} onToggle={text || block.tool?.detailOmitted ? () => setOverride(!open) : undefined}
        side={
          running && held ? <span>waiting</span> : running ? (
            <>
              {shell && sessionId ? <button type="button" onClick={() => { setOverride(false); shell.showCommand(sessionId, block.id, command); }} className="order-1 cursor-default rounded px-1 font-medium text-cs-text outline-none hover:underline focus-visible:ring-1 focus-visible:ring-cs-local">Show terminal</button> : null}
              <span>{elapsed != null ? `running, ${shortTime(Math.max(elapsed, 0)).replace(/\.\d/, "")}` : "running"}</span>
              {shell && sessionId ? (
                <button type="button" aria-label="Stop" title="Stop the agent" onClick={() => shell.stop(sessionId)} className="order-2 grid size-6 cursor-default place-items-center rounded-md outline-none hover:bg-cs-selected hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">
                  <ShellIcon name="stop" size={12} />
                </button>
              ) : null}
            </>
          ) : (
            <>
              {block.tool?.background ? <span>in the background</span> : failed ? <span className={/declined|failed/.test(endedAs(block)) ? "text-cs-bad" : ""}>{endedAs(block)}</span> : state === "pending" ? <span>stopped</span> : <ShellIcon name="check" size={13} className="text-cs-ok" />}
              {time != null ? <span>{shortTime(time)}</span> : null}
            </>
          )
        }
      >
        <span title={command}>{command.split("\n")[0]}</span>
      </CardHead>
      {open && (text || command.includes("\n")) ? (
        <pre data-command-output className="cs-scroll max-h-72 min-w-0 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-xs leading-[19px] text-cs-muted">
          {command.includes("\n") && !repeats ? <span className="text-cs-text">{command}{"\n"}</span> : null}
          {shown.length < lines.length ? <span className="text-cs-faint">{lines.length - shown.length} lines above{"\n"}</span> : null}
          <ColoredText text={shown.join("\n")} />
        </pre>
      ) : null}
    </section>
  );
}

/** Lines of a change shown before "Show all". */
const DIFF_LINES = 14;

export function DiffLines({ preview, cwd }: { preview: ToolPreview; cwd?: string }) {
  const [all, setAll] = useState(false);
  const lines = preview.lines ?? [];
  if (lines.length === 0) return null;
  const shown = all || lines.length <= DIFF_LINES + 2 ? lines : lines.slice(0, DIFF_LINES);
  return (
    <div className="min-w-0">
      <div data-diff-lines className="cs-scroll max-h-[420px] overflow-auto py-1 font-mono text-xs leading-[19px]">
        <div className="w-max min-w-full">
          {shown.map((line, index) => line.file ? (
            <div key={index} className="mt-1 border-t border-cs-line px-3 pt-1 font-medium text-cs-text">{shortPath(line.text, cwd)}</div>
          ) : (
            <div
              key={index}
              className={`flex whitespace-pre px-3 ${line.kind === "add" ? "bg-(--cs-add-wash) text-(--cs-add-ink)" : line.kind === "del" ? "bg-(--cs-del-wash) text-(--cs-del-ink)" : "text-cs-muted"}`}
            >
              <span aria-hidden className="w-5 shrink-0 select-none">{line.kind === "add" ? "+" : line.kind === "del" ? "-" : ""}</span>
              <span>{highlight(line.text || " ", line.kind === "context")}</span>
            </div>
          ))}
        </div>
      </div>
      {/* Not inside the list: its scrollbar would lie over the button. */}
      {shown.length < lines.length ? (
        <button type="button" onClick={() => setAll(true)} className="cursor-default px-3 pb-1.5 pt-0.5 font-sans text-xs text-cs-faint outline-none hover:text-cs-text focus-visible:underline">
          Show all {lines.length} lines
        </button>
      ) : preview.omitted ? <p className="px-3 py-1 font-sans text-xs text-cs-wait">{preview.omitted.toLocaleString()} more lines are not shown here.</p> : null}
    </div>
  );
}

export function DiffCount({ preview }: { preview?: ToolPreview }) {
  const count = (kind: string) => preview?.lines?.filter((line) => line.kind === kind).length ?? 0;
  const added = preview?.additions ?? count("add");
  const removed = preview?.deletions ?? count("del");
  return (
    <>
      {added ? <span className="text-cs-add">+{added}</span> : null}
      {removed ? <span className="text-cs-del">-{removed}</span> : null}
      {!added && !removed && preview?.contentOnly && preview.lines ? <span>{preview.lines.length === 1 ? "1 line" : `${preview.lines.length} lines`}</span> : null}
    </>
  );
}

function EditCard({ block, cwd, done, held, onOpenDiff, onOpenFile }: Card) {
  const [override, setOverride] = useState<boolean | null>(null);
  const preview = useRewrite(block, cwd);
  const state = toolCallState(block);
  const failed = state === "rejected";
  const open = override ?? !done;
  const path = preview?.path ?? preview?.fileName;
  const name = path ? shortPath(path, cwd) : toolCallLabel(block, cwd).replace(/^(Edit|Write)\s+/i, "");
  const openFile = onOpenDiff ?? onOpenFile;
  const error = failed && isFailedStatus(block.tool?.status) ? block.tool?.detail?.trim() : undefined;
  return (
    <section aria-label={`Change to ${name}`} data-edit-card={state} className={CARD}>
      <CardHead
        icon="diff" label={open ? "Hide the change" : "Show the change"} open={open} onToggle={preview?.lines?.length ? () => setOverride(!open) : undefined}
        side={failed ? <span className="text-cs-bad">{block.approval?.decided === "deny" ? "declined" : "not applied"}</span> : held && !done && state === "pending" ? <span>waiting</span> : <DiffCount preview={preview} />}
      >
        {path && openFile ? (
          <button type="button" title={`Open ${name}`} onClick={() => openFile(path)} className="relative max-w-full cursor-default truncate align-bottom outline-none hover:underline focus-visible:underline">{name}</button>
        ) : name}
      </CardHead>
      {open && preview ? <DiffLines preview={preview} cwd={cwd} /> : null}
      {error ? <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-xs leading-[19px] text-cs-muted">{error}</pre> : null}
    </section>
  );
}

/** What was asked, whole. Text that is cut says so. */
export function AskedText({ text, lines = DIFF_LINES }: { text: string; lines?: number }) {
  const [all, setAll] = useState(false);
  const rows = text.split("\n");
  // One very long line hides as much as many short ones.
  const cut = !all && (rows.length > lines + 2 || text.length > lines * 140);
  const shown = cut ? rows.slice(0, lines).join("\n").slice(0, lines * 140) : text;
  return (
    <>
      <pre className="cs-scroll max-h-[420px] overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-[18px] text-cs-muted">{shown}{cut ? "…" : ""}</pre>
      {cut ? (
        <button type="button" onClick={() => setAll(true)} className="cursor-default py-1 text-xs text-cs-wait outline-none hover:text-cs-text focus-visible:underline">
          {rows.length > lines + 2 ? `Show all ${rows.length} lines` : "Show the whole command"}
        </button>
      ) : null}
    </>
  );
}

/**
 * Whether a person clicked with a mouse or a trackpad. A key on a button that has the
 * focus, and a press through the accessibility interface, come as a click with no count.
 * A program that macOS lets control the pointer cannot be told apart.
 */
const isPointerClick = (event: { detail: number; nativeEvent: { isTrusted: boolean } }) => event.nativeEvent.isTrusted && event.detail > 0;

/** The agent stopped to ask. What it will do is shown whole, above the answer. */
function AskCard({ block, cwd, harness, onApproval, renderQuestion }: Shared & { block: Block }) {
  const approval = block.approval;
  const preview = useRewrite(block, cwd);
  if (!approval) return null;
  const ask = askFor(withPreview(block, preview), harness, cwd);
  const own = !!approval.site || !!approval.signIn;
  // Host text comes from the harness: plain text only, never a link.
  const network = networkApprovalView(approval);
  return (
    <section data-ask-card role="group" aria-label={ask.title} className={`${ASK_CARD_CLASS} @container min-w-0 overflow-hidden rounded-[10px] border border-cs-wait/45 bg-[color-mix(in_srgb,var(--color-cs-wait)_9%,var(--cs-under,var(--color-cs-canvas)))]`}>
      {/* A grid, not a line that wraps: answers that do not fit beside the title would end up above the command. */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 py-2.5 pl-3.5 pr-2.5 @min-[540px]:grid-cols-[minmax(180px,1fr)_auto]">
        <p className="min-w-0 text-sm font-medium leading-5">{ask.title}</p>
        {/* Its own full line, so a long command is not squeezed beside the buttons. A narrow card has it above them. */}
        <div className="min-w-0 pr-1 @min-[540px]:order-last @min-[540px]:col-span-2">
          {/* How long it waits can stand at its end. */}
          <AskedText text={ask.detail} lines={approval.personOnly ? Infinity : undefined} />
          {approval.reason ? <p className="cs-scroll max-h-20 overflow-auto whitespace-pre-wrap break-words pt-1 text-[13px] leading-[18px]">{harness ? HARNESS_TITLE[harness] : "It"} says: “{approval.reason}”</p> : null}
          {network ? <p className="break-all pt-0.5 text-xs text-cs-muted">Network access to <span className="font-mono">{network.host}</span> ({network.protocol})</p> : null}
        </div>
        {own || !onApproval ? null : (
          // Where they do not fit in one line, the plain yes and no come first.
          <div className="flex min-w-0 max-w-full flex-wrap-reverse items-center justify-end gap-1 justify-self-end text-sm [&_button]:whitespace-nowrap [&_[data-allow-for-chat]]:h-[30px] [&_[data-allow-for-chat]]:max-w-72 [&_[data-allow-for-chat]]:truncate [&_[data-allow-for-chat]]:bg-transparent [&_[data-allow-for-chat]]:px-2 [&_[data-allow-for-chat]]:text-[13px] [&_[data-allow-for-chat]]:text-cs-muted [&_[data-allow-for-chat]:hover]:text-cs-text [&_[data-approval-rule-menu]]:h-[30px] [&_[data-approval-rule-menu]]:w-7 [&_[data-approval-rule-menu]]:shrink-0 [&_[data-approval-rule-menu]]:bg-transparent">
            <div className="flex min-w-0 max-w-full items-center">
              <ApprovalRuleMenu approval={approval} onApproval={onApproval} />
              <AllowForChatButton approval={approval} onApproval={onApproval} />
              {network?.alwaysAllowHost ? (
                <button type="button" onClick={() => onApproval(approval.requestId, "allow", alwaysAllowHostOptions(network.alwaysAllowHost!))} className="h-[30px] max-w-56 cursor-default truncate rounded-[7px] px-2 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">Always allow {network.alwaysAllowHost}</button>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button type="button" onClick={() => onApproval(approval.requestId, "deny")} className="h-[30px] cursor-default rounded-[7px] px-2.5 text-cs-muted outline-none hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">Deny</button>
              <button type="button" title={approval.personOnly ? "Takes a click, not a key" : undefined} onClick={(event) => (!approval.personOnly || isPointerClick(event)) && onApproval(approval.requestId, "allow")} className="h-[30px] cursor-default rounded-[7px] bg-cs-text px-3 font-medium text-cs-canvas outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-cs-local">Allow once</button>
            </div>
          </div>
        )}
      </div>
      {own ? <div className="px-3.5 pb-3 [&_[data-site-line]]:hidden">{renderQuestion(block)}</div> : null}
      {preview?.kind === "write" && preview.lines?.length ? <div className="cs-well border-t border-cs-wait/25"><DiffLines preview={preview} cwd={cwd} /></div> : null}
    </section>
  );
}

/** Milliseconds since `from`, once a second, while the chat is on screen. */
function useElapsed(from?: number): number | null {
  const visible = useContext(TranscriptVisibility);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (from == null || !visible) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [from, visible]);
  return from == null ? null : Math.max(0, now - from);
}
