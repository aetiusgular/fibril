import { useShellSettings } from "./model/shellSettings";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { gitBranches } from "../../platform/tauri/fs";
import { isLocalProject, loadArchivedProjects, loadPinnedProjects, loadProjectRailOrder, subscribeProjectPathsChanged, type RecentProject } from "../projects/model/recents";
import { projectKey } from "../../shared/lib/paths";
import { useProjectTabLook } from "../workspace/ui/ProjectTabStub";
import { machineIsGone, useRemoteMachines } from "../connections/model/connections";
import { REMOTE_PROJECTS_CHANGED, remoteProjectFor } from "../connections/model/remoteProjects";
import { botAt, useBots } from "../bots/model/bots";
import { isChatHome } from "./model/chatHome";
import { projectMark, useChatTokens } from "./model/chatLayout";
import { newDeck, parseDeck, syncDeck, type Deck } from "./model/deck";
import type { ShellProject } from "./ui/ChatSidebar";

function windowLabel(): string {
  try {
    return getCurrentWindow().label;
  } catch {
    return "main";
  }
}

function loadDeck(key: string): Deck | null {
  try {
    return parseDeck(JSON.parse(localStorage.getItem(key) ?? "null"));
  } catch {
    return null;
  }
}

/** This window's panes, kept in step with App's tabs and saved for the next launch. */
export function useDeck(tabIds: readonly string[], activeTabId: string) {
  const [key] = useState(() => `fibril.deck.${windowLabel()}`);
  const [stored, setStored] = useState<Deck>(() => loadDeck(key) ?? newDeck(tabIds, activeTabId));
  const deck = useMemo(() => syncDeck(stored, tabIds, activeTabId), [stored, tabIds, activeTabId]);
  const live = useRef(deck);
  live.current = deck;
  useEffect(() => {
    if (deck !== stored) setStored(deck);
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(key, JSON.stringify(deck));
      } catch {
        // Not kept past this window.
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [deck, stored, key]);
  const change = useCallback((next: (deck: Deck) => Deck) => {
    live.current = next(live.current);
    setStored(live.current);
  }, []);
  return { deck, change };
}

/** Which folders are git repositories; asked once each. */
function useRepos(paths: readonly string[]): ReadonlySet<string> {
  const [repos, setRepos] = useState<ReadonlySet<string>>(new Set());
  const asked = useRef(new Set<string>());
  const list = paths.join("\n");
  useEffect(() => {
    for (const path of list.split("\n")) {
      if (!path || asked.current.has(path) || !isLocalProject(path)) continue;
      asked.current.add(path);
      gitBranches(path).then(
        (found) => {
          if (found.current || found.branches.length > 0 || found.detached) setRepos((now) => new Set(now).add(projectKey(path)));
        },
        () => undefined,
      );
    }
  }, [list]);
  return repos;
}

/** The sidebar's projects, and the project a folder belongs to. */
export function useShellProjects(recents: readonly RecentProject[]) {
  const [order, setOrder] = useState(loadProjectRailOrder);
  useEffect(() => subscribeProjectPathsChanged(() => setOrder(loadProjectRailOrder())), []);
  const look = useProjectTabLook();
  const tokens = useChatTokens();
  const paths = useMemo(() => {
    const open = recents.map((entry) => entry.path).filter((path) => path !== "~" && !isChatHome(path));
    const rank = new Map(order.map((path, i) => [projectKey(path), i]));
    const pinned = new Set(loadPinnedProjects().map(projectKey));
    return [...open].sort((a, b) => Number(pinned.has(projectKey(b))) - Number(pinned.has(projectKey(a))) || (rank.get(projectKey(a)) ?? 1e6) - (rank.get(projectKey(b)) ?? 1e6));
  }, [recents, order]);
  const repos = useRepos(paths);
  // Machines say what is a repository along with their chats.
  const [machines, setMachines] = useState(0);
  useEffect(() => {
    const changed = () => setMachines((count) => count + 1);
    window.addEventListener(REMOTE_PROJECTS_CHANGED, changed);
    return () => window.removeEventListener(REMOTE_PROJECTS_CHANGED, changed);
  }, []);
  const projectOf = useCallback(
    (path: string): ShellProject | null => {
      if (!path || path === "~" || isChatHome(path)) return null;
      const { key, name, color, logoPath } = look(path);
      const there = remoteProjectFor(path);
      return {
        path, key, name, color: projectMark(color, tokens), logo: logoPath,
        repo: there ? !!there.repo : repos.has(key),
        ...(there ? { machine: there.environmentId } : {}),
      };
    },
    [look, tokens, repos, machines],
  );
  // The projects of a machine that was removed come back with it.
  const { machines: known } = useRemoteMachines();
  // A bot has a folder like a project, and its own place in the sidebar.
  const bots = useBots();
  const projects = useMemo(
    () => paths.flatMap((path) => projectOf(path) ?? []).filter(({ path, machine }) => !botAt(path, bots) && (!machine || !machineIsGone(machine))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [paths, projectOf, known, bots],
  );
  // Read again whenever the list changes: taking a project out changes both.
  const removed = useMemo(
    () => loadArchivedProjects().flatMap(({ path }) => projectOf(path) ?? []).filter(({ path, key, machine }) => !botAt(path, bots) && (!machine || !machineIsGone(machine)) && !projects.some((project) => project.key === key)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projects, projectOf, known, bots],
  );
  return { projects, removed, projectOf };
}

/** When each tab was last on screen, for the card on top of a folded project. */
export function useLastSeen(activeTabId: string): (id: string) => number {
  const seen = useRef(new Map<string, number>());
  useEffect(() => {
    seen.current.set(activeTabId, Date.now());
  }, [activeTabId]);
  return useCallback((id: string) => seen.current.get(id) ?? 0, []);
}

/** Whether charts and drawings show as pictures in a reply, or as their source. */
export const useVisuals = () => {
  const on = !useShellSettings().off.includes("visuals");
  return on;
};
