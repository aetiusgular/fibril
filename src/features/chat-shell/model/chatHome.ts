import { invoke } from "@tauri-apps/api/core";
import { pathKey } from "../../../shared/lib/paths";
import { isRemoteChatHome } from "../../connections/model/remoteProjects";
import { isRemoteProjectPath } from "../../projects/model/recents";

const ROOT_KEY = "fibril.chatsRoot";
let root: string | null = null;

/** Where chats without a project keep their files. */
export async function loadChatsRoot(): Promise<string> {
  root = await invoke<string>("chat_home", { name: null });
  try {
    localStorage.setItem(ROOT_KEY, root);
  } catch {
    // Read again next launch.
  }
  return root;
}
export async function newChatHome(): Promise<string> {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return invoke<string>("chat_home", { name: id });
}
/** True for a chat that has no project: it works in its own folder. */
export function isChatHome(path: string | undefined): boolean {
  if (path && isRemoteProjectPath(path)) return isRemoteChatHome(path);
  if (root === null) {
    try {
      root = localStorage.getItem(ROOT_KEY) ?? "";
    } catch {
      root = "";
    }
  }
  if (!root || !path) return false;
  const key = pathKey(path);
  const base = pathKey(root);
  return key === base || key.startsWith(`${base}/`);
}
/** Empty folders of chats are cleared at launch; one that is written in again gets its folder back. */
export async function keepChatHome(path: string): Promise<void> {
  if (isRemoteProjectPath(path) || !isChatHome(path) || pathKey(path) === pathKey(root ?? "")) return;
  const name = path.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  await invoke("chat_home", { name });
}
/** Tests only. */
export function setChatsRootForTest(path: string) {
  root = path;
}
