import { emit, listen } from "@tauri-apps/api/event";
import { getAllWebviewWindows, getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useEffect, useRef } from "react";
import { abortQuit, handleQuitRequested } from "../../app/model/appLifecycle";
import { basename } from "../../platform/tauri/fs";
import { getPtyStatus } from "../../platform/tauri/pty";
import { projectName } from "../../shared/lib/paths";
import { unsavedAmong } from "../files/model/unsavedText";
import { isBlankSession } from "../projects/model/projectReturn";
import type { ProjectTerminalDock } from "../projects/model/projectTerminal";
import { isRemoteProjectPath } from "../projects/model/recents";
import { clearComposerDraft, getComposerDraft, getComposerFiles, getComposerPaths, setComposerDraft } from "../sessions/model/draftCache";
import { isPreparingHandoff } from "../sessions/model/handoff";
import { isInFlightSession } from "../sessions/model/inFlight";
import { canDispatchQueuedHead } from "../sessions/model/messageQueue";
import { sessionDisplayTitle, type Session } from "../sessions/model/session";
import { terminalTabLabel } from "../terminal/model/terminalTab";
import { leafIds, type WorkspaceTab } from "../workspace/model/layout";
import { ANSWER, ASK, QUICK, type Answer, type Ask } from "./quickWork";

/**
 * What a restart would cut off, asked of every window: each one knows only
 * its own chats, terminals and texts. A window that does not answer counts as
 * busy, and as not saved. Only the quick composer's may be silent.
 */
const WORK_LIMIT_MS = 2_000;
const SAVE_LIMIT_MS = 10_000;

export type OpenWorkspace = {
  sessions: readonly Session[];
  tabs: readonly WorkspaceTab[];
  docks: readonly ProjectTerminalDock[];
  cwd: string;
  /** Ids of the files with unsaved changes, also those too long to keep. */
  dirty?: ReadonlySet<string>;
  /** Whether a tab is there again after a restart. */
  reopens: (tab: WorkspaceTab) => boolean;
};

async function askWindows(what: Ask["what"], limit: number): Promise<{ answers: Answer[]; silent: string[] }> {
  const id = crypto.randomUUID();
  // As `is_workspace_window` in window.rs.
  const labels = async () =>
    (await getAllWebviewWindows())
      .map((one) => one.label)
      .filter((label) => (label === QUICK ? what === "work" : !/^(quick-composer-git$|page-)/.test(label)));
  const open = new Set(await labels());
  const answers: Answer[] = [];
  let done = () => {};
  const all = new Promise<void>((resolve) => { done = resolve; });
  const off = await listen<Answer>(ANSWER, ({ payload }) => {
    if (payload.id !== id || !open.delete(payload.from)) return;
    answers.push(payload);
    if (!open.size) done();
  });
  const timer = setTimeout(done, limit);
  try {
    await emit(ASK, { id, what } satisfies Ask);
    if (open.size) await all;
  } finally {
    clearTimeout(timer);
    off();
  }
  // One that closed meanwhile has nothing to say.
  const silent = open.size ? (await labels()).filter((label) => label !== QUICK && open.has(label)) : [];
  return { answers, silent };
}

/** What each window showed when it last answered, to tell them apart. */
const projects = new Map<string, string>();
function windowName(label: string): string {
  if (label === "main") return "The main window";
  const project = projects.get(label);
  return project ? `The window with “${projectName(project)}”` : "Another window";
}

/** One line for each thing a restart would cut off. */
export async function findWork(): Promise<string[]> {
  const unknown = "A window that does not say what it runs";
  try {
    const { answers, silent } = await askWindows("work", WORK_LIMIT_MS);
    for (const { from, project } of answers) if (project) projects.set(from, project);
    return [...answers.flatMap((answer) => answer.work ?? [unknown]), ...(silent.length ? [unknown] : [])];
  } catch {
    return [unknown];
  }
}

/** False when a window did not save, so nothing should restart. Tells `onSilent` which, when they only gave no answer. */
export async function saveWindows(onSilent?: (windows: string[]) => void): Promise<boolean> {
  const { answers, silent } = await askWindows("save", SAVE_LIMIT_MS);
  if (!answers.every((answer) => answer.saved)) return false;
  if (silent.length) onSilent?.(silent.map(windowName));
  return !silent.length;
}

/** The restart did not happen. */
export async function letWindowsGoOn(): Promise<void> {
  await emit(ASK, { id: "", what: "go-on" } satisfies Ask);
}

/** Text in a box that keeps none, such as a side question. */
function looseTexts({ sessions }: OpenWorkspace): string[] {
  const known = new Set(sessions.map((session) => getComposerDraft(session.id)?.trim()));
  return [...document.querySelectorAll<HTMLTextAreaElement>("textarea.composer-field")]
    .map((box) => box.value)
    .filter((text) => text.trim() && !known.has(text.trim()));
}

/** Other boxes: chats keep theirs, notes and plans save themselves, and a terminal's is not for text. */
const BOXES = 'textarea:not(.composer-field):not(.markdown-source-field):not([aria-label="Plan markdown"]):not(.xterm-helper-textarea)';
/** What the person typed last in each box, since the app fills some by itself. */
const typed = new WeakMap<EventTarget, string>();
const onInput = ({ target }: Event) => {
  if (target instanceof HTMLTextAreaElement) typed.set(target, target.value);
};

function typedBoxes(): string[] {
  return [...document.querySelectorAll<HTMLTextAreaElement>(BOXES)]
    // React keeps `defaultValue` equal to what it put there.
    .filter((box) => box.value.trim() && (typed.get(box) === box.value || box.value !== box.defaultValue))
    .map((box) => {
      const label =
        box.getAttribute("aria-label") ||
        document.getElementById(box.getAttribute("aria-labelledby") ?? "")?.textContent ||
        box.labels?.[0]?.firstChild?.textContent ||
        // Without the shortcut some end with.
        box.placeholder.replace(/\s*\([^)]*\)$|…$/, "");
      return label ? `Your text in “${label.trim()}”` : "Your text in a box without a name";
    });
}

/** Files with unsaved changes that the saved workspace does not bring back. */
function lostFiles({ tabs, reopens, dirty }: OpenWorkspace): string[] {
  const filesOf = (some: readonly WorkspaceTab[]) => some.flatMap((tab) => tab.editorPanes.flatMap((pane) => pane.files));
  const unsaved = (some: readonly WorkspaceTab[]) => new Set(unsavedAmong(filesOf(some).map((file) => file.path)).map(({ path }) => path));
  const held = unsaved(tabs);
  const back = unsaved(tabs.filter(reopens));
  const lost = filesOf(tabs).filter((file) => (held.has(file.path) || dirty?.has(file.id)) && !back.has(file.path));
  return [...new Set(lost.map((file) => file.path))].map((path) => `Unsaved changes in the file “${basename(path)}”`);
}

const named = (session: Session) => `“${sessionDisplayTitle(session.title, session.harness)}”`;

async function workHere(open: OpenWorkspace): Promise<string[]> {
  const chats = open.sessions
    .filter(
      (session) =>
        !isRemoteProjectPath(session.cwd) &&
        (isInFlightSession(session) || session.worktreePreparing || isPreparingHandoff(session) || canDispatchQueuedHead(session)),
    )
    .map((session) => `The chat ${named(session)}`);
  const terminals = [
    ...open.tabs.flatMap((tab) => [...tab.editorPanes, ...(tab.terminalPanes ?? [])]),
    ...open.docks.map((dock) => dock.pane),
  ].flatMap((pane) => pane.files.filter((file) => file.terminal && !file.command));
  const commands = await Promise.all(
    terminals.map(async (file) => {
      const running = (await getPtyStatus(file.id).catch(() => null))?.foreground?.trim();
      return running ? [`${running} in the terminal “${terminalTabLabel(file)}”`] : [];
    }),
  );
  // Text comes back, and files by their path. A pasted picture has none.
  const pictures = open.sessions
    .filter((session) => getComposerFiles(session.id).some((file) => !file.path))
    .map((session) => `The pasted picture in your unsent message in ${named(session)}`);
  return [...chats, ...commands.flat(), ...pictures, ...lostFiles(open), ...typedBoxes()];
}

/**
 * Texts are kept by chat, but not every chat with one opens again: the box on
 * a project's page, new chats in a second window, side questions. These are
 * noted and get a tab after the restart.
 */
const BACK = "fibril.updateText.";
const SIDE = "side-";

function forgetTexts() {
  for (const key of Object.keys(localStorage)) if (key.startsWith(BACK)) localStorage.removeItem(key);
}

/** As draftCache.ts writes it. */
const keptDraft = (id: string): { text: string; files?: string[] } | null => JSON.parse(localStorage.getItem(`fibril.draft.${id}`) ?? "null");

function keepTexts(open: OpenWorkspace) {
  const again = new Set(open.tabs.filter(open.reopens).flatMap((tab) => leafIds(tab.layout)));
  for (const session of open.sessions) {
    const text = getComposerDraft(session.id) ?? "";
    const files = getComposerFiles(session.id).filter((file) => file.path).length || getComposerPaths(session.id).length;
    if (!text.trim() && !files) continue;
    // Written again, since a full disk is not told of while typing.
    setComposerDraft(session.id, text);
    const kept = keptDraft(session.id);
    if (kept?.text !== text || (kept.files?.length ?? 0) !== files) throw new Error("not kept");
    if (!again.has(session.id) && (session.inboxAsk || isBlankSession(session))) localStorage.setItem(BACK + session.id, session.cwd);
  }
  looseTexts(open).forEach((text, i) => {
    // The same name when it is saved again. It becomes a chat of its own after the restart.
    const id = `${SIDE}${getCurrentWebviewWindow().label}-${i}`;
    setComposerDraft(id, text);
    localStorage.setItem(BACK + id, open.cwd);
  });
}

async function save(open: OpenWorkspace): Promise<boolean> {
  try {
    keepTexts(open);
    return await handleQuitRequested();
  } catch {
    return false;
  }
}

/** Answers for this window, and brings texts back after the restart. `bringBack` is left out in a second window. */
export function useRestartHost(read: () => OpenWorkspace, bringBack?: (sessionId: string, cwd: string) => void) {
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    if (bringBack) {
      try {
        const back = Object.keys(localStorage).flatMap((key) => (key.startsWith(BACK) ? [[key.slice(BACK.length), localStorage.getItem(key)!]] : []));
        forgetTexts();
        for (const [kept, cwd] of back) {
          const text = getComposerDraft(kept);
          if (!text && !keptDraft(kept)?.files?.length) continue;
          const id = kept.startsWith(SIDE) ? crypto.randomUUID() : kept;
          if (id !== kept) {
            setComposerDraft(id, text ?? "");
            clearComposerDraft(kept);
          }
          bringBack(id, cwd);
        }
      } catch {
        // No storage, so no texts either.
      }
    }
    document.addEventListener("input", onInput, true);
    const from = getCurrentWebviewWindow().label;
    const off = listen<Ask>(ASK, async ({ payload: { id, what } }) => {
      if (what === "go-on") {
        abortQuit();
        forgetTexts();
        return;
      }
      const answer: Answer = what === "work" ? { id, from, project: latest.current().cwd, work: await workHere(latest.current()) } : { id, from, saved: await save(latest.current()) };
      await emit(ANSWER, answer);
    });
    return () => {
      document.removeEventListener("input", onInput, true);
      void off.then((stop) => stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
