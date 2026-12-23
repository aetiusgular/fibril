// @vitest-environment happy-dom
import { act, createElement, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../features/sessions/model/session";
import { newTab, type WorkspaceTab } from "../../features/workspace/model/layout";
import { useIdleSessionDetach } from "./useIdleSessionDetach";
import { useProjectDraft } from "./useProjectDraft";

vi.mock("../../integrations/harness/core/registry", () => ({ forgetHarnessSession: vi.fn() }));

let root: Root;
let container: HTMLDivElement;
let made = 0;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  made = 0;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const chat = (id: string, cwd = "/repo"): Session => ({ ...newSession("claude", cwd), id });
const later = (ms = 250) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

/** The page's draft next to what lets go of chats without a tab, as in the app. */
function mount(first: { path?: string; tabs?: WorkspaceTab[] }) {
  let props = { path: first.path, tabs: first.tabs ?? [newTab("open")] };
  const seen = {} as { sessions: Session[]; draft?: Session; onSent: (id: string) => void; set: (next: (prev: Session[]) => Session[]) => void };
  function Workspace({ path, tabs }: { path?: string; tabs: WorkspaceTab[] }) {
    const [sessions, setSessions] = useState<Session[]>([chat("open")]);
    const sessionsRef = useRef(sessions);
    sessionsRef.current = sessions;
    const tabsRef = useRef(tabs);
    tabsRef.current = tabs;
    const held = useRef(new Set<string>());
    useIdleSessionDetach({
      sessions, sessionsRef, tabs, tabsRef, orchestrationRuns: [], liveAgentsEnabled: false, unseenFinishedIds: new Set(),
      openingSessionIds: useRef(new Set<string>()), loadedSessionCache: useRef(new Map()), skipForgetSessionIds: held, persistSession: () => undefined, setSessions,
    });
    const { draft, onSent } = useProjectDraft({ path, sessions, setSessions, held, create: (cwd) => chat(`draft-${++made}`, cwd) });
    Object.assign(seen, { sessions, draft, onSent, set: setSessions });
    return null;
  }
  act(() => root.render(createElement(Workspace, props)));
  return { seen, show: (next: Partial<typeof props>) => act(() => root.render(createElement(Workspace, (props = { ...props, ...next })))) };
}

it("keeps the same chat behind a project page's box, however long it is open", async () => {
  const { seen } = mount({ path: "/repo" });
  expect(seen.draft?.id).toBe("draft-1");
  for (let round = 0; round < 5; round++) await later();
  expect(seen.draft?.id).toBe("draft-1");
  expect(made).toBe(1);
});

it("still has it after another page, and starts a new one for another project", async () => {
  const { seen, show } = mount({ path: "/repo" });
  await later();
  show({ path: undefined });
  await later();
  show({ path: "/repo" });
  await later();
  expect(seen.draft?.id).toBe("draft-1");
  show({ path: "/else" });
  await later();
  expect(seen.draft).toMatchObject({ id: "draft-2", cwd: "/else" });
  expect(seen.sessions.map((session) => session.id)).toEqual(["open", "draft-2"]);
});

it("lets go of it once it was sent and has a tab of its own", async () => {
  const { seen, show } = mount({ path: "/repo" });
  await later();
  // Sending gives it a tab and leaves the page, all in one go.
  act(() => {
    seen.set((prev) => prev.map((session) => (session.id === "draft-1" ? { ...session, blocks: [{ id: "q", role: "user", text: "Hi" }] } : session)));
    seen.onSent("draft-1");
    show({ path: undefined, tabs: [newTab("open"), newTab("draft-1")] });
  });
  await later();
  expect(seen.sessions.map((session) => session.id)).toEqual(["open", "draft-1"]);
  // Its tab closed, it goes the way of every other chat.
  show({ tabs: [newTab("open")] });
  await later();
  expect(seen.sessions.map((session) => session.id)).toEqual(["open"]);
});
