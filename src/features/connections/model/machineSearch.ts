import { searchSessionMessages } from "../../search/model/appSearch";
import type { SessionSearchHit, SessionSearchResult } from "../../sessions/data/sessionStore";
import { knownRemoteMachines, remoteMachineTrouble, remoteRequest } from "./connections";
import { keptChatsWith } from "./keptChats";
import { machineChat } from "./machineChats";
import type { HostSearch } from "./protocol";

/** One that is away is looked through by what was kept of its chats here. */
async function inKept(environmentId: string, query: string): Promise<SessionSearchHit[]> {
  const hits: SessionSearchHit[] = [];
  for (const { session } of await keptChatsWith(environmentId, query)) {
    const row = machineChat(session.id)?.row;
    if (!row) continue;
    const found = searchSessionMessages([{ id: row.id, cwd: row.cwd, harness: row.harness, title: row.title, updatedAt: row.updatedAt, blocks: session.blocks }], query);
    for (const { sessionId, cwd, harness, updatedAt, blockId, role, preview } of found.slice(0, 5))
      hits.push({ kind: "message", sessionId, cwd, harness, title: row.title, updatedAt, blockId, role, preview, ...(row.archived ? { archived: true } : {}) });
  }
  return hits;
}

/** Looks for a text in the chats on all machines. Each looks through its own. */
export async function searchMachineChats(query: string): Promise<SessionSearchResult> {
  const text = query.trim();
  if (!text) return { hits: [], truncated: false };
  const found = await Promise.all(
    knownRemoteMachines().map(async ({ id, environmentId }): Promise<SessionSearchResult> => {
      if (!remoteMachineTrouble(id))
        try {
          const { hits, truncated } = await remoteRequest<HostSearch>(id, "sessions.search", { query: text });
          return {
            truncated,
            hits: hits.flatMap(({ projectId: _, ...hit }) => {
              const row = machineChat(hit.sessionId)?.row;
              return row ? [{ ...hit, cwd: row.cwd }] : [];
            }),
          };
        } catch {
          /* it went away just now, or its program is older */
        }
      return { hits: await inKept(environmentId, text), truncated: false };
    }),
  );
  return { hits: found.flatMap(({ hits }) => hits), truncated: found.some(({ truncated }) => truncated) };
}
