import { isEqualOrInside, pathKey } from "../../../shared/lib/paths";
import { summarizeToolUse } from "../../session-panel/model/sessionToolUse";
import { sessionDisplayTitle, type Block, type HarnessId } from "../../sessions/model/session";
import type { SessionSummary } from "../../sessions/data/sessionStore";

export type EditedBy = {
  /** The title of the chat that changed a file, by the file's key. The chat used last wins. */
  chats: Map<string, string>;
  /** Every chat of the folder was looked at. */
  all: boolean;
};
type Told = { harness: HarnessId; cwd: string; blocks: readonly Block[] };

/** Reading a chat takes a moment, so only the latest ones are looked at. */
const MOST_CHATS = 30;
const known = new Map<string, readonly string[]>();

const editedFiles = ({ harness, cwd, blocks }: Told) =>
  summarizeToolUse(blocks, { harness, cwd }).items.filesEdited.flatMap((item) => (item.path ? [pathKey(item.path)] : []));

/** Which chat changed which file below `root`, from what the chats say they did. */
export async function editedBy(
  root: string,
  chats: readonly SessionSummary[],
  source: { open: (id: string) => Told | undefined; read: (id: string) => Promise<Told | null> },
): Promise<EditedBy> {
  const here = chats
    .filter((chat) => [chat.worktreeCwd, chat.cwd].some((cwd) => !!cwd && (isEqualOrInside(cwd, root) || isEqualOrInside(root, cwd))))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const out = new Map<string, string>();
  let all = here.length <= MOST_CHATS;
  for (const chat of here.slice(0, MOST_CHATS)) {
    const open = source.open(chat.id);
    const key = `${chat.id} ${chat.updatedAt}`;
    let files = open ? editedFiles(open) : known.get(key);
    if (!files) {
      const told = await source.read(chat.id).catch(() => null);
      if (!told) { all = false; continue; }
      files = editedFiles(told);
      known.set(key, files);
    }
    for (const file of files) if (!out.has(file)) out.set(file, sessionDisplayTitle(chat.title, chat.harness));
  }
  return { chats: out, all };
}
